import { config } from './config.js';
import * as store from './state.js';
import { bus } from './events.js';
import { localClock, localDay, formatLocal, inWindow } from './almaty.js';
import { runGeneration, runPublish, publishItem, setItemStatus, editItem, stopAgent, resumeAgent } from './agent.js';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from './config.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tg(method, params = {}) {
  const res = await fetch(`${config.telegramApiBase}/bot${config.telegramToken}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  const body = await res.json().catch(() => ({}));
  if (!body.ok) throw new Error(body.description ?? `${method}: ${res.status}`);
  return body.result;
}

const send = (chatId, text, extra = {}) =>
  tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });

const kb = (rows) => ({ reply_markup: { inline_keyboard: rows } });

const HELP = [
  '<b>Команды</b>',
  '/status — состояние, очередь, брак последнего прогона',
  '/queue — ближайшие материалы с кнопками',
  '/next — что уйдёт следующим',
  '/run — суточный прогон (один вызов модели)',
  '/publish — слить всё, чему пришло время',
  '/dropped — что выбросил фильтр',
  '/edit &lt;id&gt; &lt;текст&gt; — переписать материал (проходит тот же фильтр)',
  '/stop — kill switch, /resume — снять',
].join('\n');

function statusText(s) {
  const blocked = store.blockedReason(s);
  const pending = s.queue.filter((i) => i.status === 'pending');
  const published = s.queue.filter((i) => i.status === 'published');
  const failed = s.queue.filter((i) => i.status === 'failed');
  const last = s.runs.at(-1);
  const next = pending.slice().sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];

  return [
    blocked ? `⛔️ <b>Остановлен</b> — ${esc(blocked)}` : config.dryRun ? '🟡 <b>Сухой прогон</b> — в Threads ничего не уходит' : '🟢 <b>В эфире</b>',
    `${formatLocal()} по Алматы · окно ${config.windowStartHour}:00–${config.windowEndHour}:00 ${inWindow() ? '(открыто)' : '(закрыто)'}`,
    '',
    `В очереди: <b>${pending.length}</b> · ушло сегодня: <b>${published.length}</b>${failed.length ? ` · с ошибкой: <b>${failed.length}</b>` : ''}`,
    last ? `Прогон ${esc(last.day)}: предложено ${last.submitted}, в эфир ${last.kept}, брак ${Math.round((last.rejectRate ?? 0) * 100)}%` : 'Прогонов ещё не было',
    next ? `Следующий — ${localClock(new Date(next.dueAt))}, ${next.kind === 'post' ? 'пост' : 'реплай'}` : 'Впереди на сегодня пусто',
  ].join('\n');
}

const statusKeyboard = (s) => kb([[
  { text: '▶️ Прогон', callback_data: 'cmd:run' },
  { text: '📤 Опубликовать', callback_data: 'cmd:publish' },
  store.blockedReason(s)
    ? { text: '✅ Возобновить', callback_data: 'cmd:resume' }
    : { text: '⛔️ Стоп', callback_data: 'cmd:stop' },
]]);

function itemText(item) {
  const head = `${localClock(new Date(item.dueAt))} · ${item.kind === 'post' ? 'ПОСТ' : 'РЕПЛАЙ'}${item.risk === 'med' ? ' · risk med' : ''}`;
  const tail = item.kind === 'reply'
    ? `\n\n↳ под @${esc(item.targetUser || 'постом')} — ${esc(item.why ?? '')}\n${esc(item.targetUrl ?? '')}`
    : item.format ? `\n\n↳ формат: ${esc(item.format)}` : '';
  return `<code>${esc(head)}</code>\n\n${esc(item.text)}${tail}`;
}

const itemKeyboard = (item) => kb([[
  item.status === 'skipped'
    ? { text: '↩️ Вернуть', callback_data: `back:${item.id}` }
    : { text: '🚫 Пропустить', callback_data: `skip:${item.id}` },
  { text: '📨 Отправить сейчас', callback_data: `now:${item.id}` },
]]);

function droppedText(s) {
  const day = s.lastRunDay;
  const file = day && path.join(STATE_DIR, 'runs', `${day}.json`);
  if (!file || !fs.existsSync(file)) return 'Разбора последнего прогона нет.';
  let run;
  try { run = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 'Файл прогона не читается.'; }
  const dropped = run.screened?.dropped ?? [];
  if (!dropped.length) return 'Фильтр ничего не снял — редкий день.';

  const groups = new Map();
  for (const d of dropped) groups.set(d.reason, (groups.get(d.reason) ?? 0) + 1);
  const lines = [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${n} × ${esc(reason)}`);
  return [`<b>Выброшено за ${esc(day)}: ${dropped.length}</b>`, ...lines, '', `Пример: <i>${esc(dropped[0].text.slice(0, 160))}</i>`].join('\n');
}

/* ---------- обработка апдейтов ---------- */

async function handleCommand(chatId, text) {
  const [cmd, ...rest] = text.trim().split(/\s+/);
  const arg = rest.join(' ');
  const s = store.load();

  switch (cmd.replace(/@.*$/, '')) {
    case '/start':
    case '/help':
      return send(chatId, `Пульт Threads-агента (Алматы).\n\n${HELP}`);

    case '/status':
      return send(chatId, statusText(s), statusKeyboard(s));

    case '/queue': {
      const pending = s.queue
        .filter((i) => i.status === 'pending' || i.status === 'skipped')
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
        .slice(0, 8);
      if (!pending.length) return send(chatId, 'Очередь пуста — запустите /run.');
      await send(chatId, `<b>Впереди на ${esc(localDay())}: ${pending.length}</b>`);
      for (const item of pending) await send(chatId, itemText(item), itemKeyboard(item));
      return null;
    }

    case '/next': {
      const next = s.queue.filter((i) => i.status === 'pending').sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
      return next ? send(chatId, itemText(next), itemKeyboard(next)) : send(chatId, 'Впереди на сегодня пусто.');
    }

    case '/run': {
      await send(chatId, 'Собираю CONTEXT и генерю сутки…');
      const res = await runGeneration({ force: arg === 'force' });
      return send(chatId, res.message);
    }

    case '/publish': {
      const res = await runPublish();
      return send(chatId, res.message);
    }

    case '/dropped':
      return send(chatId, droppedText(s));

    case '/edit': {
      const [id, ...words] = rest;
      if (!id || !words.length) return send(chatId, 'Формат: /edit &lt;id&gt; новый текст');
      const res = await editItem(id, words.join(' '));
      return send(chatId, res.message);
    }

    case '/stop': {
      const res = await stopAgent();
      return send(chatId, `⛔️ ${res.message}`);
    }

    case '/resume': {
      const res = await resumeAgent();
      return send(chatId, `✅ ${res.message}`);
    }

    default:
      return send(chatId, `Не знаю такую команду.\n\n${HELP}`);
  }
}

async function handleCallback(chatId, messageId, data) {
  const [action, id] = data.split(':');
  if (action === 'cmd') {
    const res = id === 'run' ? await runGeneration()
      : id === 'publish' ? await runPublish()
      : id === 'stop' ? await stopAgent()
      : id === 'resume' ? await resumeAgent()
      : { message: 'Не знаю такую кнопку' };
    await send(chatId, res.message);
    const s = store.load();
    return send(chatId, statusText(s), statusKeyboard(s));
  }

  const res = action === 'skip' ? await setItemStatus(id, 'skipped')
    : action === 'back' ? await setItemStatus(id, 'pending')
    : action === 'now' ? await publishItem(id)
    : { ok: false, message: 'Не знаю такую кнопку' };

  const item = store.load().queue.find((i) => i.id === id);
  if (item) {
    await tg('editMessageText', {
      chat_id: chatId, message_id: messageId, text: itemText(item),
      parse_mode: 'HTML', disable_web_page_preview: true,
      ...(item.status === 'published' || item.status === 'dry-run' ? {} : itemKeyboard(item)),
    }).catch(() => {});
  }
  return send(chatId, res.message);
}

/* ---------- уведомления ---------- */

function subscribe(notify) {
  bus.on('generated', (s) => notify([
    `📋 Прогон ${esc(s.day)} готов`,
    `постов ${s.posts}, реплаев ${s.replies}, брак ${Math.round(s.stats.rejectRate * 100)}%`,
    s.dropped.length ? `фильтр снял ${s.dropped.length} — /dropped` : '',
  ].filter(Boolean).join('\n')));

  bus.on('failed', (item) => notify(`⚠️ Не ушло (${item.kind}): ${esc(item.error ?? 'ошибка')}\n\n${esc(item.text.slice(0, 160))}`));
  bus.on('stopped', (reason) => notify(`⛔️ Автостоп: ${esc(reason)}\nСнять — /resume`));
  if (config.telegramVerbose) {
    bus.on('published', (item) => notify(`✅ ${item.kind === 'post' ? 'Пост' : 'Реплай'} ушёл: ${esc(item.text.slice(0, 120))}`));
  }
}

/* ---------- запуск ---------- */

/**
 * Long polling: getUpdates держит соединение, поэтому вебхук и белый IP не нужны —
 * агент может стоять на любой машине за NAT.
 */
export function startTelegram({ log = () => {} } = {}) {
  if (!config.telegramToken) { log('Telegram: токен не задан, бот не поднят'); return null; }
  if (!config.telegramAdmins.length) { log('Telegram: не задан TELEGRAM_ADMIN_IDS — бот не поднят, иначе им сможет управлять кто угодно'); return null; }

  const notify = (text) => {
    for (const chatId of config.telegramAdmins) send(chatId, text).catch((err) => log(`Telegram: ${err.message}`));
  };
  subscribe(notify);

  let running = true;
  let offset = 0;

  (async () => {
    try {
      const me = await tg('getMe');
      log(`Telegram: бот @${me.username} на связи, админов ${config.telegramAdmins.length}`);
    } catch (err) {
      log(`Telegram: не поднялся — ${err.message}`);
      return;
    }

    let backoff = 1000;
    while (running) {
      try {
        const updates = await tg('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] });
        backoff = 1000;
        for (const u of updates) {
          offset = u.update_id + 1;
          const chatId = String(u.message?.chat?.id ?? u.callback_query?.message?.chat?.id ?? '');
          if (!config.telegramAdmins.includes(chatId)) {
            if (u.message) await send(chatId, `Бот приватный. Ваш chat id: <code>${esc(chatId)}</code> — впишите его в TELEGRAM_ADMIN_IDS, если это ваш агент.`).catch(() => {});
            continue;
          }
          try {
            if (u.callback_query) {
              await tg('answerCallbackQuery', { callback_query_id: u.callback_query.id }).catch(() => {});
              await handleCallback(chatId, u.callback_query.message.message_id, u.callback_query.data);
            } else if (u.message?.text) {
              await handleCommand(chatId, u.message.text);
            }
          } catch (err) {
            log(`Telegram: обработка апдейта — ${err.message}`);
            await send(chatId, `Не вышло: ${esc(err.message)}`).catch(() => {});
          }
        }
      } catch (err) {
        if (!running) break;
        log(`Telegram: опрос — ${err.message}`);
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 60000);
      }
    }
  })();

  return { stop() { running = false; }, notify };
}
