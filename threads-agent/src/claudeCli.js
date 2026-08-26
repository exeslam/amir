import { spawn } from 'node:child_process';
import { config } from './config.js';

/**
 * Второй способ дозвониться до модели: локальный Claude Code в режиме -p.
 * Оплата идёт по вашей подписке, а не по API-ключу.
 *
 * Два важных ограничения, из-за которых команда собрана именно так:
 *  1. --bare не читает OAuth-логин (ему нужен ANTHROPIC_API_KEY), поэтому режим
 *     подписки работает только без него — а значит CLI подтягивает контекст
 *     рабочего каталога. Запускаем в каталоге агента: тут нет CLAUDE.md, хуков и
 *     .mcp.json, так что тянуть нечего.
 *  2. --system-prompt заменяет промпт Claude Code целиком: агенту не нужны ни
 *     инструменты, ни кодовый харнесс, только текст по нашим правилам.
 */

const SCHEMA = {
  type: 'object',
  properties: {
    replies: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          target_url: { type: 'string' },
          why: { type: 'string' },
          text: { type: 'string' },
          risk: { type: 'string', enum: ['low', 'med'] },
        },
        required: ['target_url', 'why', 'text', 'risk'],
        additionalProperties: false,
      },
    },
    posts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          hook: { type: 'string' },
          text: { type: 'string' },
          format: { type: 'string' },
          source_url: { type: 'string' },
          verify: { type: 'string' },
        },
        required: ['hook', 'text', 'format', 'source_url', 'verify'],
        additionalProperties: false,
      },
    },
    dropped: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, reason: { type: 'string' } },
        required: ['text', 'reason'],
        additionalProperties: false,
      },
    },
    notes: { type: 'string' },
  },
  required: ['replies', 'posts', 'dropped', 'notes'],
  additionalProperties: false,
};

function run(args, { cwd, timeout }) {
  return new Promise((resolve, reject) => {
    const child = spawn(config.claudeBin, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`CLI не ответил за ${timeout / 1000} c`)); }, timeout);
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`не удалось запустить ${config.claudeBin}: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`CLI вышел с кодом ${code}: ${(err || out).trim().slice(0, 300)}`));
      resolve(out);
    });
  });
}

export async function complete({ system, user }) {
  const args = [
    '-p', user,
    '--system-prompt', system,
    '--model', config.model,
    '--output-format', 'json',
    '--json-schema', JSON.stringify(SCHEMA),
    '--permission-mode', 'dontAsk',
  ];

  const raw = await run(args, { cwd: config.claudeCwd, timeout: config.claudeTimeoutMs });
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error(`CLI вернул не JSON: ${raw.slice(0, 200)}`);
  }
  if (body.is_error) throw new Error(`CLI: ${body.result ?? 'ошибка выполнения'}`);

  const structured = body.structured_output;
  if (!structured) throw new Error('CLI не отдал structured_output — проверьте версию Claude Code');

  return {
    text: JSON.stringify(structured),
    usage: {
      input_tokens: body.usage?.input_tokens ?? 0,
      cache_read_input_tokens: body.usage?.cache_read_input_tokens ?? 0,
      output_tokens: body.usage?.output_tokens ?? 0,
      // Считается на стороне CLI и при оплате подпиской ничего не списывает —
      // держим просто как ориентир по объёму прогона.
      total_cost_usd: body.total_cost_usd ?? 0,
    },
  };
}
