import { config } from './config.js';
import * as api from './anthropic.js';
import * as cli from './claudeCli.js';

/** Один вызов модели — через API-ключ или через локальный Claude Code (подписка). */
export function complete(args) {
  return config.provider === 'cli' ? cli.complete(args) : api.complete(args);
}

export { parseJson } from './anthropic.js';
