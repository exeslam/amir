import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Один поддельный Telegram на весь файл: config читает адрес при импорте,
// поэтому порт должен быть постоянным.
let pending = [];
let sent = [];
const server = http.createServer(async (req, res) => {
  const method = req.url.split('/').pop();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const params = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  const reply = (result) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, result })); };

  if (method === 'getMe') return reply({ username: 'test_bot' });
  if (method === 'getUpdates') { const out = pending; pending = []; return reply(out); }
  sent.push({ method, params });
  return reply({ message_id: sent.length });
});

const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
process.env.TELEGRAM_API_BASE = `http://127.0.0.1:${port}`;
process.env.TELEGRAM_BOT_TOKEN = 'test-token';
process.env.TELEGRAM_ADMIN_IDS = '555';
process.env.DRY_RUN = '1';
process.env.STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-state-'));

const { STATE_DIR } = await import('../src/config.js');
const store = await import('../src/state.js');
const { bus } = await import('../src/events.js');
const { startTelegram } = await import('../src/telegram.js');

fs.mkdirSync(STATE_DIR, { recursive: true });

const bot = startTelegram({ log: () => {} });
test.after(() => {
  bot.stop();
  bus.removeAllListeners();
  server.close();
  fs.rmSync(STATE_DIR, { recursive: true, force: true });
});

function reset() {
  sent = [];
  pending = [];
  if (fs.existsSync(path.join(STATE_DIR, 'KILL'))) fs.rmSync(path.join(STATE_DIR, 'KILL'));
  const due = new Date(Date.now() + 3600_000).toISOString();
  store.save({
    ...store.load(), stopped: false, stopReason: null, lastRunDay: null, published: [], runs: [],
    queue: [{
      id: 'reply-x', kind: 'reply', status: 'pending', attempts: 0, risk: 'low', dueAt: due,
      text: 'Арычная сеть была системой: вода шла самотёком сверху вниз и поила деревья вдоль улиц.',
      targetUrl: 'https://threads.net/@a/1', targetUser: 'a', why: 'вспоминают арыки',
    }],
  });
}

let id = 100;
const push = (update) => { pending.push({ update_id: id++, ...update }); };
const msg = (text, chatId = 555) => push({ message: { chat: { id: chatId }, text } });
const tap = (data) => push({ callback_query: { id: `q${id}`, data, message: { message_id: 7, chat: { id: 555 } } } });

async function waitFor(fn, ms = 5000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const hit = fn();
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 30));
  }
  return null;
}
const said = (re) => waitFor(() => sent.find((s) => re.test(s.params.text ?? '')));

test('/status отвечает сводкой владельцу', async () => {
  reset();
  msg('/status');
  const out = await said(/В очереди/);
  assert.ok(out, 'бот не ответил');
  assert.match(out.params.text, /Сухой прогон|В эфире|Остановлен/);
});

test('чужому чату бот не подчиняется', async () => {
  reset();
  msg('/stop', 999);
  assert.ok(await said(/Бот приватный/));
  assert.equal(store.blockedReason(store.load()), null, 'посторонний остановил агента');
});

test('/stop и /resume двигают kill switch', async () => {
  reset();
  msg('/stop');
  assert.ok(await said(/остановлен/i));
  assert.match(store.blockedReason(store.load()) ?? '', /kill switch/);

  msg('/resume');
  assert.ok(await said(/возобновлена/i));
  assert.equal(store.blockedReason(store.load()), null);
});

test('правка из Telegram проходит тот же фильтр', async () => {
  reset();
  msg('/edit reply-x Вчера заметил, что арыки во дворе засыпали и деревья сохнут прямо на глазах у всей улицы.');
  assert.match((await said(/нельзя/))?.params.text ?? '', /личный опыт/);
  assert.match(store.load().queue[0].text, /^Арычная сеть/, 'текст всё-таки подменили');

  msg('/edit reply-x Арыки в городе работали самотёком: вода шла сверху вниз по уклону и поила деревья вдоль улиц без насосов.');
  assert.ok(await said(/сохран/i));
  assert.match(store.load().queue[0].text, /^Арыки в городе/);
});

test('кнопка «Пропустить» меняет статус и правит сообщение', async () => {
  reset();
  tap('skip:reply-x');
  assert.ok(await waitFor(() => sent.find((s) => s.method === 'editMessageText')));
  assert.equal(store.load().queue[0].status, 'skipped');
  assert.ok(await said(/Пропущено/));
});

test('/queue показывает материал с кнопками', async () => {
  reset();
  msg('/queue');
  const card = await waitFor(() => sent.find((s) => /Арычная сеть/.test(s.params.text ?? '')));
  assert.ok(card, 'карточка не пришла');
  const buttons = card.params.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepEqual(buttons, ['skip:reply-x', 'now:reply-x']);
});

test('отказ публикации прилетает уведомлением', async () => {
  reset();
  bus.emit('failed', { kind: 'reply', error: '429 rate limit', text: 'какой-то текст' });
  assert.match((await said(/Не ушло/))?.params.text ?? '', /429/);
});
