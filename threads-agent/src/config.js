import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// STATE_DIR выносится наружу: тесты и вторая копия агента не трогают рабочее состояние.
export const STATE_DIR = process.env.STATE_DIR ? path.resolve(process.env.STATE_DIR) : path.join(ROOT, 'state');
export const KILL_FILE = path.join(STATE_DIR, 'KILL');

// Минималистичный .env-парсер: зависимостей у проекта нет принципиально.
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadDotEnv();

const num = (key, def) => {
  const v = Number(process.env[key]);
  return Number.isFinite(v) ? v : def;
};
const list = (key, def = []) =>
  (process.env[key] ?? '').split(',').map((s) => s.trim()).filter(Boolean).length
    ? process.env[key].split(',').map((s) => s.trim()).filter(Boolean)
    : def;

export const config = {
  // api — прямой вызов Messages API по ключу; cli — локальный Claude Code по подписке
  provider: (process.env.MODEL_PROVIDER ?? 'api') === 'cli' ? 'cli' : 'api',
  claudeBin: process.env.CLAUDE_BIN ?? 'claude',
  claudeCwd: process.env.CLAUDE_CWD ?? ROOT,
  claudeTimeoutMs: num('CLAUDE_TIMEOUT_MS', 10 * 60000),

  anthropicKey: process.env.ANTHROPIC_API_KEY ?? '',
  model: process.env.AGENT_MODEL ?? 'claude-opus-5',
  maxTokens: num('AGENT_MAX_TOKENS', 6000),
  // Кэш окупается только при прогонах чаще, чем раз в час (TTL кэша — максимум час).
  cachePrompt: process.env.CACHE_PROMPT === '1',

  threadsToken: process.env.THREADS_ACCESS_TOKEN ?? '',
  threadsUserId: process.env.THREADS_USER_ID ?? 'me',

  keywords: list('COLLECT_KEYWORDS', ['Алматы', 'Казахстан']),
  accounts: list('COLLECT_ACCOUNTS', []),
  contextMaxItems: num('CONTEXT_MAX_ITEMS', 20),
  contextItemChars: num('CONTEXT_ITEM_CHARS', 300),
  recentLimit: num('RECENT_LIMIT', 30),

  timezone: 'Asia/Almaty',
  windowStartHour: num('WINDOW_START_HOUR', 9),
  windowEndHour: num('WINDOW_END_HOUR', 23),
  postsPerDay: num('POSTS_PER_DAY', 4),
  repliesPerDay: num('REPLIES_PER_DAY', 14),
  replyGapMinMinutes: num('REPLY_GAP_MIN_MINUTES', 20),
  replyGapMaxMinutes: num('REPLY_GAP_MAX_MINUTES', 90),

  telegramToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
  telegramAdmins: list('TELEGRAM_ADMIN_IDS', []),
  telegramVerbose: process.env.TELEGRAM_VERBOSE === '1',
  telegramApiBase: process.env.TELEGRAM_API_BASE ?? 'https://api.telegram.org',

  runsKeep: num('RUNS_KEEP', 60),

  uiPort: num('UI_PORT', 4747),
  uiHost: process.env.UI_HOST ?? '127.0.0.1',

  maxRejectRate: num('MAX_REJECT_RATE', 0.7),
  maxConsecutiveApiErrors: num('MAX_CONSECUTIVE_API_ERRORS', 3),
  dryRun: (process.env.DRY_RUN ?? '1') !== '0',

  // Threads: лимит 500, держим запас
  textLimit: 450,
};

export function requireEnv(keys) {
  const missing = keys.filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Не заданы переменные окружения: ${missing.join(', ')}`);
}
