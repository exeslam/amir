import test from 'node:test';
import assert from 'node:assert/strict';
import { planDay, due } from '../src/schedule.js';
import { config } from '../src/config.js';
import { atLocal, localHour } from '../src/almaty.js';
import { parseJson } from '../src/anthropic.js';

const kept = {
  posts: Array.from({ length: 6 }, (_, i) => ({ text: `пост ${i}`, hook: 'h', format: 'f', source_url: '' })),
  replies: Array.from({ length: 20 }, (_, i) => ({ text: `реплай ${i}`, target_url: `u${i}`, target_id: String(i) })),
};

test('очередь укладывается в окно и в суточные лимиты', () => {
  const day = '2026-08-26';
  const now = atLocal(day, 8, 0);
  const q = planDay(kept, { now, day });

  const posts = q.filter((i) => i.kind === 'post');
  const replies = q.filter((i) => i.kind === 'reply');
  assert.equal(posts.length, config.postsPerDay);
  assert.ok(replies.length <= config.repliesPerDay);

  for (const item of q) {
    const h = localHour(new Date(item.dueAt));
    assert.ok(h >= config.windowStartHour && h < config.windowEndHour, `${item.id} в ${h}:00`);
  }
});

test('паузы между реплаями в заданном диапазоне', () => {
  const day = '2026-08-26';
  const replies = planDay(kept, { now: atLocal(day, 8, 0), day })
    .filter((i) => i.kind === 'reply')
    .map((i) => new Date(i.dueAt).getTime())
    .sort((a, b) => a - b);
  for (let i = 1; i < replies.length; i++) {
    const gap = (replies[i] - replies[i - 1]) / 60000;
    assert.ok(gap >= config.replyGapMinMinutes - 0.01, `пауза ${gap}`);
    assert.ok(gap <= config.replyGapMaxMinutes + 0.01, `пауза ${gap}`);
  }
});

test('прогон в середине дня не планирует задним числом', () => {
  const day = '2026-08-26';
  const now = atLocal(day, 17, 30);
  for (const item of planDay(kept, { now, day })) {
    assert.ok(new Date(item.dueAt) >= now, item.id);
  }
});

test('после окна очередь пустая', () => {
  const day = '2026-08-26';
  assert.equal(planDay(kept, { now: atLocal(day, 23, 30), day }).length, 0);
});

test('due отдаёт только наступившее и только pending', () => {
  const now = new Date('2026-08-26T12:00:00Z');
  const queue = [
    { id: 'a', status: 'pending', dueAt: '2026-08-26T11:00:00Z' },
    { id: 'b', status: 'pending', dueAt: '2026-08-26T13:00:00Z' },
    { id: 'c', status: 'published', dueAt: '2026-08-26T10:00:00Z' },
  ];
  assert.deepEqual(due(queue, now).map((i) => i.id), ['a']);
});

test('parseJson переживает markdown-обёртку и мусор вокруг', () => {
  assert.deepEqual(parseJson('```json\n{"replies":[]}\n```'), { replies: [] });
  assert.deepEqual(parseJson('Вот результат:\n{"posts":[1]}\nготово'), { posts: [1] });
});
