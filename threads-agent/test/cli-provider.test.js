import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Поддельный claude: пишет полученные аргументы в файл и отвечает так же, как настоящий -p.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-cli-'));
const argsFile = path.join(dir, 'args.json');
const fake = path.join(dir, 'claude');
const envelope = {
  type: 'result', is_error: false, session_id: 's1', total_cost_usd: 0.041,
  usage: { input_tokens: 9800, output_tokens: 7100, cache_read_input_tokens: 0 },
  result: 'ok',
  structured_output: {
    replies: [{ target_url: 'https://threads.net/@a/1', why: 'есть что добавить', text: 'Смог зимой держится из-за инверсии.', risk: 'low' }],
    posts: [{ hook: 'Аль-Фараби', text: 'Аль-Фараби проектировали как обход города.', format: 'объяснение', source_url: '', verify: '' }],
    dropped: [{ text: 'вчера заметил', reason: 'личный опыт' }],
    notes: 'CONTEXT перекошен',
  },
};

fs.writeFileSync(fake, `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
if (process.env.FAKE_FAIL === '1') { process.stderr.write('Invalid API key'); process.exit(1); }
process.stdout.write(${JSON.stringify(JSON.stringify(envelope))});
`);
fs.chmodSync(fake, 0o755);

process.env.MODEL_PROVIDER = 'cli';
process.env.CLAUDE_BIN = fake;
process.env.AGENT_MODEL = 'claude-sonnet-5';

const { complete, parseJson } = await import('../src/model.js');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('провайдер cli зовёт Claude Code и разбирает structured_output', async () => {
  const res = await complete({ system: 'системный промпт', user: 'CONTEXT…' });
  const parsed = parseJson(res.text);
  assert.equal(parsed.replies.length, 1);
  assert.equal(parsed.posts[0].format, 'объяснение');
  assert.equal(res.usage.output_tokens, 7100);
  assert.equal(res.usage.total_cost_usd, 0.041);
});

test('команда собрана так, чтобы работала подписка и строгий JSON', async () => {
  await complete({ system: 'системный промпт', user: 'CONTEXT…' });
  const args = JSON.parse(fs.readFileSync(argsFile, 'utf8'));

  assert.ok(!args.includes('--bare'), '--bare отключает вход по подписке');
  assert.equal(args[0], '-p');
  assert.equal(args[args.indexOf('--system-prompt') + 1], 'системный промпт');
  assert.equal(args[args.indexOf('--model') + 1], 'claude-sonnet-5');
  assert.equal(args[args.indexOf('--output-format') + 1], 'json');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');

  const schema = JSON.parse(args[args.indexOf('--json-schema') + 1]);
  assert.deepEqual(schema.required, ['replies', 'posts', 'dropped', 'notes']);
});

test('падение CLI превращается в понятную ошибку', async () => {
  process.env.FAKE_FAIL = '1';
  await assert.rejects(complete({ system: 's', user: 'u' }), /кодом 1: Invalid API key/);
  delete process.env.FAKE_FAIL;
});
