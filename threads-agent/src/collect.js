import { config } from './config.js';
import { keywordSearch, userThreads } from './threads.js';
import { targetAllowed } from './guardrails.js';

const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * CONTEXT — главный рычаг экономии: не больше CONTEXT_MAX_ITEMS источников
 * по CONTEXT_ITEM_CHARS знаков. Всё остальное отрезаем здесь, а не в промпте.
 */
export async function collectContext({ log = () => {} } = {}) {
  const raw = [];
  const perKeyword = Math.max(3, Math.ceil((config.contextMaxItems * 2) / Math.max(1, config.keywords.length)));

  for (const kw of config.keywords) {
    try {
      const found = await keywordSearch(kw, { limit: perKeyword });
      log(`keyword «${kw}»: ${found.length}`);
      raw.push(...found.map((i) => ({ ...i, source: `keyword:${kw}` })));
    } catch (err) {
      log(`keyword «${kw}» — ошибка: ${err.message}`);
    }
  }

  for (const account of config.accounts) {
    try {
      const found = await userThreads(account, { limit: 5 });
      log(`аккаунт @${account}: ${found.length}`);
      raw.push(...found.map((i) => ({ ...i, source: `account:${account}` })));
    } catch (err) {
      log(`аккаунт @${account} — ошибка: ${err.message}`);
    }
  }

  const seen = new Set();
  const items = [];
  for (const item of raw) {
    const text = clean(item.text);
    if (!item.permalink || !text || text.length < 40) continue;
    if (seen.has(item.permalink)) continue;
    if (!targetAllowed(text)) continue;
    seen.add(item.permalink);
    items.push({
      id: item.id,
      username: item.username ?? '',
      permalink: item.permalink,
      timestamp: item.timestamp ?? '',
      source: item.source,
      text: text.slice(0, config.contextItemChars),
    });
  }

  // Свежее — важнее: под старым постом реплай уже никто не увидит.
  items.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  return items.slice(0, config.contextMaxItems);
}

export function renderContext(items) {
  return items
    .map((i, n) => `[${n + 1}] @${i.username} ${i.timestamp}\n${i.permalink}\n${i.text}`)
    .join('\n\n');
}

export function renderRecent(recent) {
  if (!recent.length) return '(пусто — аккаунт ещё ничего не публиковал)';
  return recent.map((t, n) => `[${n + 1}] ${t}`).join('\n');
}
