import { EventEmitter } from 'node:events';

/**
 * Шина событий внутри процесса: публикация, отказ, автостоп, суточный прогон.
 * На неё подписан Telegram-бот — поэтому агент, бот и пульт живут в одном процессе
 * и у state.json один владелец.
 */
export const bus = new EventEmitter();
bus.setMaxListeners(20);
