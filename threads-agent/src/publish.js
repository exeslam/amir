import { config } from './config.js';
import { inWindow, formatLocal } from './almaty.js';
import { due } from './schedule.js';
import { publishText, publishingLimit } from './threads.js';
import { blockedReason, noteApiError, noteApiSuccess, save } from './state.js';
import { bus } from './events.js';

/** Публикация одного элемента очереди. Возвращает true, если он ушёл. */
export async function publishOne(state, item, { limit, log = () => {} }) {
  const bucket = item.kind === 'post' ? limit.posts : limit.replies;
  if (bucket.used >= bucket.quota) {
    log(`квота ${item.kind} исчерпана, откладываем ${item.id}`);
    item.status = 'quota';
    return false;
  }

  if (config.dryRun) {
    item.status = 'dry-run';
    log(`[dry-run] ${item.kind} @ ${formatLocal(new Date(item.dueAt))}: ${item.text.slice(0, 80)}…`);
    return true;
  }

  try {
    const id = await publishText(item.text, { replyToId: item.kind === 'reply' ? item.replyToId : null });
    item.status = 'published';
    item.publishedId = id;
    item.publishedAt = new Date().toISOString();
    bucket.used += 1;
    state.recent.push(item.text);
    state.published.push({ id, kind: item.kind, at: item.publishedAt, text: item.text });
    noteApiSuccess(state);
    log(`опубликовано (${item.kind}): ${item.text.slice(0, 60)}…`);
    bus.emit('published', item);
    return true;
  } catch (err) {
    item.attempts += 1;
    item.error = err.message;
    if (item.attempts >= 3) {
      item.status = 'failed';
      log(`${item.id} — отказ после ${item.attempts} попыток: ${err.message}`);
      bus.emit('failed', item);
    } else {
      item.dueAt = new Date(Date.now() + 15 * 60000).toISOString();
      log(`${item.id} — ошибка (${err.message}), перенос на 15 минут`);
    }
    noteApiError(state, err);
    return false;
  }
}

/** Текущая квота Threads; в сухом прогоне без токена спрашивать не у кого. */
export async function currentLimit() {
  return config.dryRun && !config.threadsToken
    ? { posts: { used: 0, quota: 250 }, replies: { used: 0, quota: 1000 } }
    : publishingLimit();
}

/**
 * Сливает всё, чему пришло время. Вызывается кроном раз в 5–10 минут
 * или циклом `agent run`. Перед публикацией — реальная квота Threads.
 */
export async function publishDue(state, { now = new Date(), log = () => {} } = {}) {
  const blocked = blockedReason(state);
  if (blocked) { log(`стоп: ${blocked}`); return { published: 0, blocked }; }
  if (!inWindow(now)) { log(`вне окна ${config.windowStartHour}:00–${config.windowEndHour}:00 по Алматы`); return { published: 0 }; }

  const items = due(state.queue, now);
  if (!items.length) { log('нечего публиковать'); return { published: 0 }; }

  let limit;
  try {
    limit = await currentLimit();
    noteApiSuccess(state);
  } catch (err) {
    log(`квоту получить не удалось: ${err.message}`);
    noteApiError(state, err);
    return { published: 0, error: err.message };
  }
  log(`квота: посты ${limit.posts.used}/${limit.posts.quota}, реплаи ${limit.replies.used}/${limit.replies.quota}`);

  let published = 0;
  for (const item of items) {
    if (blockedReason(state)) break;
    if (await publishOne(state, item, { limit, log })) published += 1;
    save(state);
  }

  save(state);
  return { published };
}
