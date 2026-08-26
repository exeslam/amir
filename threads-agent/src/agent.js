import fs from 'node:fs';
import path from 'node:path';
import { ROOT, STATE_DIR, KILL_FILE, config } from './config.js';
import * as store from './state.js';
import { generate } from './generate.js';
import { planDay } from './schedule.js';
import { publishDue, publishOne, currentLimit } from './publish.js';
import { myThreads } from './threads.js';
import { localDay } from './almaty.js';
import { inspectText } from './guardrails.js';
import { bus } from './events.js';

/**
 * Все операции агента в одном месте: их дёргают CLI, пульт и Telegram-бот.
 * Каждая идёт через withLock — параллельных записей в state.json не бывает.
 * Внутри этих функций withLock повторно вызывать нельзя (встанет очередь на саму себя).
 */

function saveRun(day, payload) {
  const dir = path.join(STATE_DIR, 'runs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${day}.json`), JSON.stringify(payload, null, 2));

  // Разбор прогона — это CONTEXT целиком, десятки килобайт в день. На сервере,
  // где живёт не только агент, каталог не должен расти бесконечно.
  const old = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().slice(0, -config.runsKeep);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
}

/** Суточный прогон: один вызов модели, дальше только публикация по расписанию. */
export function runGeneration({ force = false, log = () => {} } = {}) {
  return store.withLock(async () => {
    const s = store.load();
    const blocked = store.blockedReason(s);
    if (blocked) return { ok: false, message: `Стоп: ${blocked}` };

    const day = localDay();
    if (s.lastRunDay === day && !force) {
      return { ok: false, message: `Прогон за ${day} уже был` };
    }

    // Стейт мог потеряться (переезд, чистка) — RECENT поднимаем из аккаунта,
    // иначе агент начнёт повторять сам себя.
    if (!s.recent.length) {
      try {
        const mine = await myThreads({ limit: config.recentLimit });
        s.recent = mine.map((t) => (t.text ?? '').trim()).filter(Boolean).reverse();
        if (s.recent.length) log(`RECENT восстановлен из аккаунта: ${s.recent.length}`);
      } catch (err) {
        log(`RECENT из аккаунта не поднялся: ${err.message}`);
      }
    }

    let result;
    try {
      result = await generate({ state: s, log });
      store.noteApiSuccess(s);
    } catch (err) {
      log(`генерация не удалась: ${err.message}`);
      store.noteApiError(s, err);
      return { ok: false, message: `Генерация не удалась: ${err.message}` };
    }

    const { screened, usage, items, output } = result;
    const artifact = { day, usage, stats: screened.stats, notes: output.notes ?? '', screened, context: items };

    if (screened.stats.submitted && screened.stats.rejectRate > config.maxRejectRate) {
      const percent = Math.round(screened.stats.rejectRate * 100);
      store.stop(s, `брак ${percent}% > ${Math.round(config.maxRejectRate * 100)}%`);
      saveRun(day, artifact);
      return { ok: false, message: `Автостоп: брак ${percent}%. Разбор в state/runs/${day}.json` };
    }

    // Невыполненное со вчера протухло: под теми постами реплай уже никто не увидит.
    s.queue = planDay(screened, { day });
    s.lastRunDay = day;
    s.runs.push({ day, ...screened.stats, usage });
    store.save(s);
    saveRun(day, artifact);

    const summary = {
      day,
      posts: screened.posts.length,
      replies: screened.replies.length,
      stats: screened.stats,
      usage,
      dropped: screened.dropped,
    };
    bus.emit('generated', summary);
    return {
      ok: true,
      message: `Прогон ${day}: в очереди ${s.queue.length} (постов ${screened.posts.length}, реплаев ${screened.replies.length}), брак ${Math.round(screened.stats.rejectRate * 100)}%`,
      summary,
    };
  });
}

/** Слить всё, чему пришло время. */
export function runPublish({ log = () => {} } = {}) {
  return store.withLock(async () => {
    const s = store.load();
    const res = await publishDue(s, { log });
    return {
      ok: !res.blocked && !res.error,
      published: res.published,
      message: res.blocked ? `Стоп: ${res.blocked}` : res.error ? `Ошибка: ${res.error}` : `Опубликовано за проход: ${res.published}`,
    };
  });
}

/** Отправить один элемент очереди прямо сейчас. */
export function publishItem(id) {
  return store.withLock(async () => {
    const s = store.load();
    const item = s.queue.find((i) => i.id === id);
    if (!item) return { ok: false, message: 'Элемент очереди не найден' };
    const blocked = store.blockedReason(s);
    if (blocked) return { ok: false, message: `Стоп: ${blocked}` };
    const limit = await currentLimit();
    const ok = await publishOne(s, item, { limit });
    store.save(s);
    return {
      ok,
      message: !ok
        ? `Не ушло: ${item.error ?? item.status}`
        : config.dryRun
          ? 'Сухой прогон: помечено как отправленное, в Threads не ушло'
          : 'Ушло в Threads',
    };
  });
}

export function setItemStatus(id, status) {
  return store.withLock(() => {
    const s = store.load();
    const item = s.queue.find((i) => i.id === id);
    if (!item) return { ok: false, message: 'Элемент очереди не найден' };
    item.status = status;
    store.save(s);
    return { ok: true, message: status === 'skipped' ? 'Пропущено' : 'Вернули в очередь' };
  });
}

export function editItem(id, text) {
  return store.withLock(() => {
    const s = store.load();
    const item = s.queue.find((i) => i.id === id);
    if (!item) return { ok: false, message: 'Элемент очереди не найден' };
    const reason = inspectText(text);
    if (reason) return { ok: false, message: `Так публиковать нельзя — ${reason}` };
    item.text = text;
    store.save(s);
    return { ok: true, message: 'Текст сохранён' };
  });
}

export function stopAgent() {
  return store.withLock(() => {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(KILL_FILE, `stopped ${new Date().toISOString()}\n`);
    return { ok: true, message: 'Агент остановлен' };
  });
}

export function resumeAgent() {
  return store.withLock(() => {
    store.resume(store.load());
    return { ok: true, message: 'Работа возобновлена' };
  });
}

export { ROOT };
