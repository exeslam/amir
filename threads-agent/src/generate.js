import fs from 'node:fs';
import path from 'node:path';
import { ROOT, config } from './config.js';
import { complete, parseJson } from './anthropic.js';
import { collectContext, renderContext, renderRecent } from './collect.js';
import { screen } from './guardrails.js';
import { localDay, formatLocal } from './almaty.js';

export const SYSTEM = fs.readFileSync(path.join(ROOT, 'prompts', 'system.md'), 'utf8');

const SEASONS = [
  'зима: смог, инверсия, лёд на тротуарах, снег на пиках',
  'зима: смог, инверсия, лёд на тротуарах, снег на пиках',
  'ранняя весна: урюк цветёт, подснежники, сходит снег',
  'весна: селевая тема, зелень, первые выходные в горах',
  'весна: тюльпаны, майские в предгорьях',
  'начало лета: жара в низине, прохлада выше Аль-Фараби',
  'лето: Капчагай, Алаколь, ночная жизнь, пыль',
  'лето: пик жары, отпуска, пустой город в выходные',
  'ранняя осень: апорт, ярмарки, бабье лето',
  'осень: золотая осень в парках, первые дожди',
  'поздняя осень: начало отопительного сезона и смога',
  'зима: каток на Медеу, горнолыжка, короткий день',
];

function buildUser({ items, recent, now }) {
  const month = Number(localDay(now).slice(5, 7));
  return [
    `Сегодня по Алматы: ${formatLocal(now)}. Сезон — ${SEASONS[month - 1]}.`,
    '',
    'CONTEXT (свежие чужие посты; target_url реплая — строго permalink отсюда):',
    renderContext(items),
    '',
    `RECENT (наши последние ${recent.length} публикаций, не повторяйся по смыслу):`,
    renderRecent(recent),
    '',
    'Верни строгий JSON по схеме из системного промпта. Без markdown, без преамбулы.',
  ].join('\n');
}

/** Один вызов модели за сутки: собрать CONTEXT → сгенерить → прогнать через фильтр. */
export async function generate({ state, log = () => {} } = {}) {
  const now = new Date();
  const items = await collectContext({ log });
  log(`CONTEXT: ${items.length} источников`);
  if (!items.length) throw new Error('CONTEXT пустой — публиковать нечего, прогон отменён');

  const user = buildUser({ items, recent: state.recent, now });
  const { text, usage } = await complete({ system: SYSTEM, user });
  const output = parseJson(text);

  const screened = screen(output, { items, recent: state.recent });
  log(
    `модель: ${screened.stats.submitted} предложено, самопроверка отбросила ${screened.stats.modelDropped}; ` +
    `фильтр отбраковал ${screened.stats.rejected} (${Math.round(screened.stats.rejectRate * 100)}%)`,
  );
  return { items, output, screened, usage, user };
}
