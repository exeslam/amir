import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT, STATE_DIR, config } from './config.js';
import * as store from './state.js';
import { localDay, localClock, localMinutes, inWindow } from './almaty.js';
import { inspectText } from './guardrails.js';
import { publishOne, currentLimit } from './publish.js';

const run = promisify(execFile);
const APP = path.join(ROOT, 'web', 'app.html');

/** Страница живёт без обвязки (её же можно опубликовать как есть) — скелет добавляем здесь. */
function page() {
  const body = fs.readFileSync(APP, 'utf8');
  const title = /<title>(.*?)<\/title>/.exec(body)?.[1] ?? 'Пульт Threads-агента';
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
</head>
<body>
${body.replace(/<title>.*?<\/title>\s*/, '')}
</body>
</html>`;
}

function lastRun(state) {
  const day = state.lastRunDay;
  if (!day) return {};
  const file = path.join(STATE_DIR, 'runs', `${day}.json`);
  if (!fs.existsSync(file)) return {};
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

async function view(state) {
  const now = new Date();
  const run = lastRun(state);
  let quota = null;
  // В сухом прогоне без токена квота фиктивная — честнее не показывать её вовсе.
  if (!(config.dryRun && !config.threadsToken)) {
    try { quota = await currentLimit(); } catch { /* пульт не должен падать из-за квоты */ }
  }

  return {
    demo: false,
    day: localDay(now),
    localTime: localClock(now),
    nowMinutes: localMinutes(now),
    inWindow: inWindow(now),
    dryRun: config.dryRun,
    model: config.model,
    window: [config.windowStartHour, config.windowEndHour],
    blocked: store.blockedReason(state),
    lastRunDay: state.lastRunDay,
    stats: run.stats ?? state.runs.at(-1) ?? null,
    usage: run.usage ?? {},
    notes: run.notes ?? '',
    quota,
    dropped: run.screened?.dropped ?? [],
    runs: state.runs,
    queue: state.queue.map((i) => ({
      id: i.id,
      kind: i.kind,
      status: i.status,
      text: i.text,
      risk: i.risk ?? 'low',
      format: i.format ?? '',
      hook: i.hook ?? '',
      targetUrl: i.targetUrl ?? '',
      targetUser: i.targetUser ?? '',
      why: i.why ?? '',
      error: i.error ?? '',
      localTime: localClock(new Date(i.dueAt)),
      minutes: localMinutes(new Date(i.dueAt)),
    })),
  };
}

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

async function handleCommand(name) {
  const state = store.load();
  if (name === 'stop') {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(path.join(STATE_DIR, 'KILL'), `stopped ${new Date().toISOString()}\n`);
    return { state: await view(store.load()), message: 'Агент остановлен' };
  }
  if (name === 'resume') {
    store.resume(state);
    return { state: await view(store.load()), message: 'Работа возобновлена' };
  }
  if (name === 'generate' || name === 'publish') {
    const { stdout } = await run(process.execPath, [path.join(ROOT, 'bin', 'agent.js'), name], { cwd: ROOT });
    const line = stdout.trim().split('\n').at(-1) ?? '';
    return { state: await view(store.load()), message: line.replace(/^\[.*?\]\s*/, '') || 'Готово' };
  }
  throw new Error(`неизвестная команда: ${name}`);
}

async function handleItem(id, { action, text }) {
  const state = store.load();
  const item = state.queue.find((i) => i.id === id);
  if (!item) throw new Error('элемент очереди не найден');

  if (action === 'skip') {
    item.status = 'skipped';
    store.save(state);
    return { state: await view(state), message: 'Пропущено' };
  }
  if (action === 'restore') {
    item.status = 'pending';
    store.save(state);
    return { state: await view(state), message: 'Вернули в очередь' };
  }
  if (action === 'edit') {
    const reason = inspectText(text);
    if (reason) throw new Error(`Так публиковать нельзя — ${reason}`);
    item.text = text;
    store.save(state);
    return { state: await view(state), message: 'Текст сохранён' };
  }
  if (action === 'publish') {
    const blocked = store.blockedReason(state);
    if (blocked) throw new Error(blocked);
    const limit = await currentLimit();
    const ok = await publishOne(state, item, { limit });
    store.save(state);
    const message = !ok
      ? `Не ушло: ${item.error ?? item.status}`
      : config.dryRun
        ? 'Сухой прогон: помечено как отправленное, в Threads не ушло'
        : 'Ушло в Threads';
    return { state: await view(state), message };
  }
  throw new Error(`неизвестное действие: ${action}`);
}

export function serve({ port = 4747, host = '127.0.0.1' } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(page());
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        return json(res, 200, await view(store.load()));
      }
      if (req.method === 'POST' && url.pathname === '/api/command') {
        const { name } = await readBody(req);
        return json(res, 200, await handleCommand(name));
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/item/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/item/'.length));
        return json(res, 200, await handleItem(id, await readBody(req)));
      }
      json(res, 404, { error: 'нет такого маршрута' });
    } catch (err) {
      json(res, 400, { error: err.message });
    }
  });
  server.listen(port, host);
  return server;
}
