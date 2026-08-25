import { config } from './config.js';

const URL_ENDPOINT = 'https://api.anthropic.com/v1/messages';

export class ModelError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'ModelError';
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Один вызов в сутки. Системный промпт помечен cache_control — при ежедневном
 * прогоне он читается из кэша, платим в основном за CONTEXT.
 */
export async function complete({ system, user, retries = 2 }) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt) await sleep(2000 * 2 ** (attempt - 1));
    let res;
    try {
      res = await fetch(URL_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': config.anthropicKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: config.model,
          max_tokens: config.maxTokens,
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: user }],
        }),
      });
    } catch (err) {
      lastErr = new ModelError(`сеть: ${err.message}`);
      continue;
    }
    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { raw: text }; }
    if (res.ok) {
      const out = (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');
      return { text: out, usage: body.usage ?? {} };
    }
    lastErr = new ModelError(`${res.status} ${body?.error?.message ?? res.statusText}`, { status: res.status, body });
    if (res.status < 500 && res.status !== 429) break;
  }
  throw lastErr;
}

/** Модель просят отдать голый JSON, но подстраховаться дешевле, чем потерять прогон. */
export function parseJson(text) {
  const stripped = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start === -1 || end <= start) throw new ModelError('ответ модели — не JSON');
    return JSON.parse(stripped.slice(start, end + 1));
  }
}
