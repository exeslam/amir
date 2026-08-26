import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, KILL_FILE, config } from './config.js';
import { bus } from './events.js';

const FILE = path.join(STATE_DIR, 'state.json');

const EMPTY = {
  stopped: false,
  stopReason: null,
  consecutiveApiErrors: 0,
  lastRunDay: null,
  recent: [],   // тексты последних постов/реплаев — материал для проверки на дубли
  queue: [],    // { id, kind, text, targetUrl, replyToId, dueAt, status, error }
  published: [],
  runs: [],     // краткая сводка прогонов
};

export function load() {
  if (!fs.existsSync(FILE)) return structuredClone(EMPTY);
  try {
    return { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch {
    return structuredClone(EMPTY);
  }
}

export function save(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  state.recent = state.recent.slice(-config.recentLimit);
  state.published = state.published.slice(-200);
  state.runs = state.runs.slice(-30);
  fs.writeFileSync(FILE, JSON.stringify(state, null, 2));
  return state;
}

export function killed() {
  return fs.existsSync(KILL_FILE) || process.env.KILL === '1';
}

export function stop(state, reason) {
  state.stopped = true;
  state.stopReason = reason;
  save(state);
  bus.emit('stopped', reason);
  return state;
}

// Планировщик, бот и пульт живут в одном процессе, но пишут в один файл.
// Любое чтение-изменение-запись идёт через эту очередь, иначе они затирают друг друга.
let chain = Promise.resolve();
export function withLock(fn) {
  const next = chain.then(fn, fn);
  chain = next.then(() => {}, () => {});
  return next;
}

export function resume(state) {
  state.stopped = false;
  state.stopReason = null;
  state.consecutiveApiErrors = 0;
  if (fs.existsSync(KILL_FILE)) fs.rmSync(KILL_FILE);
  return save(state);
}

/** Единственная точка, где решается «можно ли вообще работать». */
export function blockedReason(state) {
  if (killed()) return 'kill switch (state/KILL или KILL=1)';
  if (state.stopped) return `автостоп: ${state.stopReason}`;
  return null;
}

export function noteApiError(state, err) {
  state.consecutiveApiErrors += 1;
  if (state.consecutiveApiErrors >= config.maxConsecutiveApiErrors) {
    stop(state, `${state.consecutiveApiErrors} ошибки API подряд (последняя: ${err?.message ?? err})`);
  }
  return save(state);
}

export function noteApiSuccess(state) {
  if (state.consecutiveApiErrors) {
    state.consecutiveApiErrors = 0;
    save(state);
  }
  return state;
}
