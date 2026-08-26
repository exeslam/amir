import { config } from './config.js';
import { atLocal, localDay } from './almaty.js';

const rand = (min, max) => min + Math.random() * (max - min);

/**
 * Раскладка суточной очереди по окну 09:00–23:00 Алматы.
 * Реплаи — приоритет (аккаунт растёт через них), поэтому они занимают
 * окно целиком, а посты расставляются равномерно поверх.
 */
export function planDay(kept, { now = new Date(), day = localDay(now) } = {}) {
  const start = Math.max(atLocal(day, config.windowStartHour).getTime(), now.getTime());
  const end = atLocal(day, config.windowEndHour).getTime();
  const queue = [];
  if (end - start < 5 * 60000) return queue;

  const posts = kept.posts.slice(0, config.postsPerDay);
  const span = end - start;
  posts.forEach((p, i) => {
    const slot = start + (span * (i + 0.5)) / Math.max(1, posts.length);
    const jitter = rand(-1, 1) * Math.min(25 * 60000, span / (posts.length * 4));
    queue.push({
      id: `post-${day}-${i}`,
      kind: 'post',
      text: p.text,
      hook: p.hook ?? '',
      format: p.format ?? '',
      sourceUrl: p.source_url ?? '',
      dueAt: new Date(Math.min(end - 60000, Math.max(start, slot + jitter))).toISOString(),
      status: 'pending',
      attempts: 0,
    });
  });

  let cursor = start + rand(0, 15) * 60000;
  kept.replies.slice(0, config.repliesPerDay).forEach((r, i) => {
    if (i) cursor += rand(config.replyGapMinMinutes, config.replyGapMaxMinutes) * 60000;
    if (cursor >= end) return;
    queue.push({
      id: `reply-${day}-${i}`,
      kind: 'reply',
      text: r.text,
      targetUrl: r.target_url,
      targetUser: r.target_user ?? '',
      replyToId: r.target_id,
      why: r.why ?? '',
      risk: r.risk ?? 'low',
      dueAt: new Date(cursor).toISOString(),
      status: 'pending',
      attempts: 0,
    });
  });

  queue.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return queue;
}

export function due(queue, now = new Date()) {
  return queue.filter((i) => i.status === 'pending' && new Date(i.dueAt) <= now);
}
