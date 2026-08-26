#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { config, STATE_DIR, KILL_FILE, requireEnv } from '../src/config.js';
import * as state from '../src/state.js';
import { generate } from '../src/generate.js';
import { myThreads } from '../src/threads.js';
import { planDay } from '../src/schedule.js';
import { publishDue } from '../src/publish.js';
import { serve } from '../src/server.js';
import { localDay, formatLocal, inWindow } from '../src/almaty.js';

const log = (msg) => console.log(`[${formatLocal()}] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function saveRun(day, payload) {
  const dir = path.join(STATE_DIR, 'runs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${day}.json`), JSON.stringify(payload, null, 2));
}

/** Суточный прогон: один вызов модели, дальше только публикация по расписанию. */
async function cmdGenerate({ force = false } = {}) {
  requireEnv(['ANTHROPIC_API_KEY', 'THREADS_ACCESS_TOKEN']);
  const s = state.load();
  const blocked = state.blockedReason(s);
  if (blocked) { log(`стоп: ${blocked}`); return s; }

  const day = localDay();
  if (s.lastRunDay === day && !force) {
    log(`прогон за ${day} уже был (--force чтобы повторить)`);
    return s;
  }

  // Стейт мог потеряться (переезд, чистка) — тогда RECENT восстанавливаем из аккаунта,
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
    state.noteApiSuccess(s);
  } catch (err) {
    log(`генерация не удалась: ${err.message}`);
    state.noteApiError(s, err);
    return s;
  }

  const { screened, usage, items } = result;
  if (screened.stats.submitted && screened.stats.rejectRate > config.maxRejectRate) {
    state.stop(s, `брак ${Math.round(screened.stats.rejectRate * 100)}% > ${Math.round(config.maxRejectRate * 100)}%`);
    log(`автостоп: ${s.stopReason}. Разбор в state/runs/${day}.json, снять — agent resume`);
    saveRun(day, { day, usage, stats: screened.stats, notes: result.output.notes ?? '', screened, context: items });
    return s;
  }

  // Невыполненное со вчера протухло: под теми постами реплай уже никто не увидит.
  s.queue = planDay(screened, { day });
  s.lastRunDay = day;
  s.runs.push({ day, ...screened.stats, usage });
  state.save(s);

  saveRun(day, { day, usage, stats: screened.stats, notes: result.output.notes ?? '', screened, context: items });
  log(`в очереди: ${s.queue.filter((i) => i.status === 'pending').length} (посты ${screened.posts.length}, реплаи ${screened.replies.length})`);
  log(`токены: вход ${usage.input_tokens ?? '?'}, из кэша ${usage.cache_read_input_tokens ?? 0}, выход ${usage.output_tokens ?? '?'}`);
  for (const d of screened.dropped) log(`  ✗ ${d.reason} — ${String(d.text).slice(0, 60)}…`);
  return s;
}

async function cmdPublish() {
  if (!config.dryRun) requireEnv(['THREADS_ACCESS_TOKEN']);
  const s = state.load();
  const res = await publishDue(s, { log });
  log(`опубликовано за проход: ${res.published}`);
}

/** Долгоживущий режим: генерим раз в сутки и сами разливаем очередь. */
async function cmdRun() {
  for (;;) {
    const s = state.load();
    const blocked = state.blockedReason(s);
    if (blocked) { log(`стоп: ${blocked} — выходим`); process.exit(0); }
    if (s.lastRunDay !== localDay() && inWindow()) await cmdGenerate();
    await cmdPublish();
    await sleep(5 * 60000);
  }
}

/** Пульт: локальная страница со всей очередью и кнопками. */
function cmdUi() {
  const port = Number(rest.find((a) => a.startsWith('--port='))?.split('=')[1] ?? 4747);
  const host = rest.includes('--open-network') ? '0.0.0.0' : '127.0.0.1';
  serve({ port, host });
  log(`пульт: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}  (Ctrl+C — выход)`);
  if (host === '0.0.0.0') log('внимание: авторизации нет, наружу открывать только через свой прокси');
}

function cmdStatus() {
  const s = state.load();
  const pending = s.queue.filter((i) => i.status === 'pending');
  console.log(`день по Алматы: ${localDay()} ${formatLocal()} (окно ${config.windowStartHour}:00–${config.windowEndHour}:00, сейчас ${inWindow() ? 'внутри' : 'вне'})`);
  console.log(`режим: ${config.dryRun ? 'DRY RUN' : 'публикация включена'}, модель ${config.model}`);
  console.log(`состояние: ${state.blockedReason(s) ?? 'работает'}`);
  console.log(`последний прогон: ${s.lastRunDay ?? '—'}, в очереди ${pending.length}, опубликовано всего ${s.published.length}`);
  for (const i of pending.slice(0, 20)) {
    console.log(`  ${formatLocal(new Date(i.dueAt))} ${i.kind.padEnd(5)} ${i.text.slice(0, 70)}…`);
  }
  const last = s.runs.at(-1);
  if (last) console.log(`последняя статистика: предложено ${last.submitted}, оставлено ${last.kept}, брак ${Math.round((last.rejectRate ?? 0) * 100)}%`);
}

function cmdStop() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(KILL_FILE, `stopped ${new Date().toISOString()}\n`);
  log('kill switch взведён: state/KILL. Снять — agent resume');
}

function cmdResume() {
  state.resume(state.load());
  log('работа возобновлена');
}

const [cmd, ...rest] = process.argv.slice(2);
const commands = {
  generate: () => cmdGenerate({ force: rest.includes('--force') }),
  publish: cmdPublish,
  run: cmdRun,
  ui: cmdUi,
  status: cmdStatus,
  stop: cmdStop,
  resume: cmdResume,
};

const fn = commands[cmd];
if (!fn) {
  console.log('Использование: agent <generate|publish|run|ui|status|stop|resume> [--force] [--port=4747]');
  process.exit(cmd ? 1 : 0);
}
try {
  await fn();
} catch (err) {
  console.error(`ошибка: ${err.message}`);
  process.exit(1);
}
