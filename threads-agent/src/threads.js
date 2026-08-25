import { config } from './config.js';

const BASE = 'https://graph.threads.net/v1.0';

export class ThreadsApiError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'ThreadsApiError';
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(pathname, { method = 'GET', params = {}, retries = 3 } = {}) {
  const url = new URL(BASE + pathname);
  const query = { ...params, access_token: config.threadsToken };
  if (method === 'GET') for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, v);

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt) await sleep(2000 * 2 ** (attempt - 1));
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: method === 'GET' ? {} : { 'content-type': 'application/x-www-form-urlencoded' },
        body: method === 'GET' ? undefined : new URLSearchParams(
          Object.fromEntries(Object.entries(query).filter(([, v]) => v != null)),
        ),
      });
    } catch (err) {
      lastErr = new ThreadsApiError(`сеть: ${err.message}`);
      continue;
    }
    const text = await res.text();
    let body;
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (res.ok) return body;
    const msg = body?.error?.message ?? res.statusText;
    lastErr = new ThreadsApiError(`${res.status} ${msg}`, { status: res.status, body });
    // 4xx кроме 429 — не ретраим, ответ не изменится
    if (res.status < 500 && res.status !== 429) break;
  }
  throw lastErr;
}

/** Свежие чужие посты по ключевому слову. */
export async function keywordSearch(keyword, { limit = 10, searchType = 'TOP' } = {}) {
  const body = await call('/keyword_search', {
    params: {
      q: keyword,
      search_type: searchType,
      fields: 'id,text,username,permalink,timestamp',
      limit,
    },
  });
  return body.data ?? [];
}

/** Посты конкретного аккаунта (для списка отслеживаемых местных). */
export async function userThreads(userId, { limit = 5 } = {}) {
  const body = await call(`/${userId}/threads`, {
    params: { fields: 'id,text,username,permalink,timestamp', limit },
  });
  return body.data ?? [];
}

/** Наши последние публикации — источник RECENT, если локальный стейт потерян. */
export async function myThreads({ limit = 30 } = {}) {
  return userThreads(config.threadsUserId, { limit });
}

/** Реальная квота публикаций перед каждым постом/реплаем. */
export async function publishingLimit() {
  const body = await call(`/${config.threadsUserId}/threads_publishing_limit`, {
    params: { fields: 'quota_usage,config,reply_quota_usage,reply_config' },
  });
  const d = body.data?.[0] ?? {};
  return {
    posts: { used: d.quota_usage ?? 0, quota: d.config?.quota_total ?? 250 },
    replies: { used: d.reply_quota_usage ?? 0, quota: d.reply_config?.quota_total ?? 1000 },
  };
}

/** Публикация в два шага: контейнер → publish. */
export async function publishText(text, { replyToId = null } = {}) {
  const created = await call(`/${config.threadsUserId}/threads`, {
    method: 'POST',
    params: { media_type: 'TEXT', text, reply_to_id: replyToId },
  });
  if (!created.id) throw new ThreadsApiError('контейнер не создан', { body: created });
  // Meta просит подождать перед publish — контейнер обрабатывается асинхронно
  await sleep(3000);
  const published = await call(`/${config.threadsUserId}/threads_publish`, {
    method: 'POST',
    params: { creation_id: created.id },
  });
  return published.id ?? created.id;
}
