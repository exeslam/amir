#!/usr/bin/env node
import { config } from '../src/config.js';
import * as store from '../src/state.js';
import { runGeneration, runPublish, stopAgent, resumeAgent } from '../src/agent.js';
import { startTelegram } from '../src/telegram.js';
import { serve } from '../src/server.js';
import { localDay, formatLocal, inWindow } from '../src/almaty.js';

const log = (msg) => console.log(`[${formatLocal()}] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(`--${name}`);
const opt = (name, def) => rest.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? def;

async function cmdGenerate() {
  const res = await runGeneration({ force: flag('force'), log });
  log(res.message);
}

async function cmdPublish() {
  const res = await runPublish({ log });
  log(res.message);
}

/**
 * Режим 24/7: планировщик, Telegram-бот и пульт в одном процессе.
 * Один владелец state.json — значит, никаких гонок между сервисами.
 */
async function cmdRun() {
  if (!flag('no-bot')) startTelegram({ log });
  if (flag('ui')) {
    serve({ port: Number(opt('port', config.uiPort)), host: config.uiHost });
    log(`пульт: http://${config.uiHost}:${opt('port', config.uiPort)}`);
  }
  log(`цикл запущен: окно ${config.windowStartHour}:00–${config.windowEndHour}:00 по Алматы, ${config.dryRun ? 'сухой прогон' : 'публикация включена'}`);

  let quiet = null;
  for (;;) {
    const s = store.load();
    const blocked = store.blockedReason(s);
    if (blocked) {
      // Не выходим: бот должен остаться на связи, чтобы можно было снять стоп.
      if (quiet !== blocked) { log(`стоп: ${blocked} — жду /resume`); quiet = blocked; }
    } else {
      quiet = null;
      if (s.lastRunDay !== localDay() && inWindow()) await cmdGenerate();
      await cmdPublish();
    }
    await sleep(5 * 60000);
  }
}

/** Пульт отдельным процессом — для локального просмотра без цикла. */
function cmdUi() {
  const port = Number(opt('port', config.uiPort));
  const host = flag('open-network') ? '0.0.0.0' : config.uiHost;
  serve({ port, host });
  log(`пульт: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}  (Ctrl+C — выход)`);
  if (host === '0.0.0.0') log('внимание: авторизации нет, наружу открывать только через свой прокси');
}

function cmdBot() {
  const bot = startTelegram({ log });
  if (!bot) process.exit(1);
}

function cmdStatus() {
  const s = store.load();
  const pending = s.queue.filter((i) => i.status === 'pending');
  console.log(`день по Алматы: ${localDay()} ${formatLocal()} (окно ${config.windowStartHour}:00–${config.windowEndHour}:00, сейчас ${inWindow() ? 'внутри' : 'вне'})`);
  console.log(`режим: ${config.dryRun ? 'DRY RUN' : 'публикация включена'}, модель ${config.model}`);
  console.log(`состояние: ${store.blockedReason(s) ?? 'работает'}`);
  console.log(`последний прогон: ${s.lastRunDay ?? '—'}, в очереди ${pending.length}, опубликовано всего ${s.published.length}`);
  for (const i of pending.slice(0, 20)) {
    console.log(`  ${formatLocal(new Date(i.dueAt))} ${i.kind.padEnd(5)} ${i.text.slice(0, 70)}…`);
  }
  const last = s.runs.at(-1);
  if (last) console.log(`последняя статистика: предложено ${last.submitted}, оставлено ${last.kept}, брак ${Math.round((last.rejectRate ?? 0) * 100)}%`);
}

const commands = {
  generate: cmdGenerate,
  publish: cmdPublish,
  run: cmdRun,
  ui: cmdUi,
  bot: cmdBot,
  status: cmdStatus,
  stop: async () => log((await stopAgent()).message + ' (снять — agent resume)'),
  resume: async () => log((await resumeAgent()).message),
};

const fn = commands[cmd];
if (!fn) {
  console.log('Использование: agent <generate|publish|run|ui|bot|status|stop|resume> [--force] [--ui] [--port=4747] [--no-bot]');
  process.exit(cmd ? 1 : 0);
}
try {
  await fn();
} catch (err) {
  console.error(`ошибка: ${err.message}`);
  process.exit(1);
}
