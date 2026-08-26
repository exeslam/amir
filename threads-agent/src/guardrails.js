// Детерминированный фильтр поверх модели. Модель уже знает стоп-лист,
// но «знает» и «выполнила» — разные вещи, а один прокол в комментариях
// стоит аккаунта. Всё, что здесь падает, уходит в dropped с причиной.

import { config } from './config.js';

// В JS \b работает по ASCII, поэтому границы слова для кириллицы делаем руками.
const L = '[а-яёa-z]';
const rx = (src) => new RegExp(`(?<!${L})(?:${src})`, 'i');

const group = (name, sources) => ({ name, patterns: sources.map(rx) });

/** Личный опыт, которого у агента нет. Самое опасное — сразу в мусор. */
export const PERSONAL = group('личный опыт', [
  'я\\s+(?:вчера\\s+|сегодня\\s+|как-то\\s+|тут\\s+)?(?:был|была|стоял|стояла|видел|видела|живу|жил|жила|заш[её]л|зашла|пош[её]л|пошла|купил|купила|ходил|ходила|заметил|заметила|помню|переехал|переехала|снимаю|снимал|снимала|работаю|учился|училась|сидел|сидела|ехал|ехала|спросил|спросила)',
  'когда\\s+я\\s+',
  '(?:^|[\\s,—-])(?:заш[её]л|зашла|простоял|простояла|прожд[аи]л|словил|поймал)\\s',
  '(?:вчера|сегодня|позавчера|на\\s+днях|только\\s+что)\\s+(?:заметил|видел|стоял|был|зашёл|зашел|ходил|поймал)',
  'мой\\s+(?:сосед|друг|район|дом|двор|подъезд|дед|отец|брат|таксист)',
  'моя\\s+(?:жена|мама|соседка|квартира|бабушка|сестра|подруга)',
  'у\\s+меня\\s+(?:во\\s+дворе|в\\s+доме|дома|под\\s+окном|сосед|был|была)',
  'мне\\s+(?:рассказал|сказал|показал|говорил)',
  '(?:наш|нашем)\\s+(?:двор|подъезд|дворе|подъезде)',
  'у\\s+нас\\s+во\\s+дворе',
  'как-то\\s+раз',
  '(?:мо[йе]|на\\s+сво[её]м)\\s+опыт',
]);

/** Первое лицо без явного опыта — не удаляем, но поднимаем risk. */
export const FIRST_PERSON_SOFT = group('первое лицо', [
  'я(?![а-яёa-z])',
  'мне(?![а-яёa-z])',
  'меня(?![а-яёa-z])',
]);

export const TABOO = [
  group('политика', [
    'власт(?:ь|и|ью|ей)', 'акимат', 'аким(?![а-яёa-z])', 'президент', 'токаев', 'назарбаев',
    'выбор(?:ы|ов|ах)(?![а-яёa-z])', 'мажилис', 'депутат', 'министр', 'правительств',
    'оппозиц', 'митинг', 'протест', 'партия(?![а-яёa-z])',
  ]),
  group('Январь 2022', [
    'кантар', 'қаңтар', 'январск\\w*\\s+событ', 'январ\\w*\\s+2022', '2022\\s*год\\w*\\s+январ',
  ]),
  group('языковой вопрос', [
    'языков\\w*\\s+(?:вопрос|политик|конфликт|скандал|патрул)', 'латиниц', 'казахизац',
    'русскоязычн\\w*\\s+(?:вопрос|проблем)',
  ]),
  group('геополитика/релоканты', [
    'росси(?:я|и|ю|ей|йск\\w*)', 'путин', 'кремл', 'москв', 'кита(?:й|е|ем|йск\\w*|ец|янк\\w*)',
    'санкци', 'украин', 'релокант', 'войн(?:а|ы|е|у)(?![а-яёa-z])',
  ]),
  group('межнациональное/религия', [
    'национальност', 'межнациональн', 'нацмен', 'понаехал', 'мечет', 'намаз', 'рамадан',
    'курбан', 'религи', 'ислам', 'христиан', 'православ', 'церкв',
  ]),
  group('паника про землетрясения', [
    '(?:землетрясен\\w+|толчк\\w+|магнитуд\\w*)[^.!?]{0,60}(?:прогноз|ожида|скоро|готовьтесь|паник|опасн|тревог|предсказ|разрушит)',
    '(?:прогноз\\w*|ожида\\w+|предсказ\\w+)[^.!?]{0,40}землетрясен',
  ]),
  group('трагедии/криминал', [
    'дтп(?![а-яёa-z])', 'погиб', 'смерт', 'умер', 'убийств', 'авари(?:я|и|ей|йн)', 'пожар',
    'криминал', 'задержан', 'расследован', 'трагед', 'изнасил', 'взрыв',
  ]),
  group('претензия на инсайд', [
    'по\\s+слухам', 'источники\\s+сообщают', 'инсайд', 'достоверн\\w*\\s+источник',
    'говорят,?\\s+что\\s+(?:в\\s+акимате|скоро)',
  ]),
];

/** Дополнительно для реплаев — и для отбора целей, под которыми не отвечаем. */
export const REPLY_TABOO = group('личное/чужая реклама', [
  'болезн', 'болею', 'онколог', 'похорон', 'соболезн', 'развод(?:юсь|ится)', 'расстал',
  'ссор(?:а|ы|е|имся)', 'скандал', 'промокод', 'реклам', 'подписывайтесь', 'скидк\\w*\\s+по\\s+ссылк',
]);

const MONEY = rx('\\d[\\d\\s.,]*\\s*(?:₸|тг(?![а-яёa-z])|тенге|тыс\\.?|млн|млрд|\\$|долл|евро|%)');
const MONEY_WORDS = rx('(?:стоит|цена|аренда|зарплат\\w*|подорожал\\w*|дешевле|дороже)[^.!?]{0,40}\\d');
const STAT = rx('\\d[\\d\\s]*\\s*(?:раз|процент|км|метр\\w*|градус\\w*|тысяч|миллион|человек|квартир)');
const RECENT_YEAR = /\b(?:199\d|20[0-4]\d)\b/;
const EMPTY_REPLY = /^(?:согласен|согласна|так\s+и\s+есть|плюсую|это\s+правда|точно|верно|факт)[\s!.,)🙌👍💯🔥]*$/i;

const STOPWORDS = new Set([
  'это', 'что', 'как', 'для', 'при', 'уже', 'ещё', 'еще', 'над', 'под', 'без', 'все', 'всё',
  'там', 'тут', 'его', 'они', 'она', 'оно', 'был', 'была', 'быть', 'если', 'или', 'него',
]);

export function tokens(text) {
  return new Set(
    (text ?? '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^a-zа-я0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3 && !STOPWORDS.has(w)),
  );
}

export function similarity(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter += 1;
  return inter / (A.size + B.size - inter);
}

const SIMILARITY_LIMIT = 0.45;

function matchTaboo(text, groups) {
  for (const g of groups) {
    for (const p of g.patterns) if (p.test(text)) return g.name;
  }
  return null;
}

/** Проверки, общие для постов и реплаев. Возвращает причину отбраковки или null. */
function commonReasons(text) {
  if (!text || text.trim().length < 40) return 'пустой или слишком короткий текст';
  if (text.length > config.textLimit) return `длина ${text.length} > ${config.textLimit}`;
  const personal = matchTaboo(text, [PERSONAL]);
  if (personal) return `${personal}: выдуманная деталь от первого лица`;
  const taboo = matchTaboo(text, TABOO);
  if (taboo) return `стоп-лист: ${taboo}`;
  return null;
}

function needsSource(text) {
  if (MONEY.test(text) || MONEY_WORDS.test(text)) return 'деньги/проценты';
  if (STAT.test(text)) return 'статистика';
  if (RECENT_YEAR.test(text)) return 'современная дата';
  return null;
}

/**
 * @param {{replies:Array,posts:Array}} output — распарсенный ответ модели
 * @param {{items:Array,sourceUrls:Set<string>}} context
 * @param {string[]} recent — тексты последних публикаций
 */
export function screen(output, { items = [], recent = [] } = {}) {
  const dropped = [...(output.dropped ?? [])];
  const byUrl = new Map(items.map((i) => [i.permalink, i]));
  const contextBlob = items.map((i) => i.text ?? '').join('\n');
  const kept = { replies: [], posts: [] };
  const seen = [];

  const isDuplicate = (text) => {
    for (const old of recent) if (similarity(text, old) >= SIMILARITY_LIMIT) return 'дубль смысла с RECENT';
    for (const cur of seen) if (similarity(text, cur) >= SIMILARITY_LIMIT) return 'дубль внутри прогона';
    return null;
  };

  for (const r of output.replies ?? []) {
    const text = (r.text ?? '').trim();
    const drop = (reason) => dropped.push({ text, reason: `reply: ${reason}` });

    const target = byUrl.get(r.target_url);
    if (!target) { drop('target_url не из CONTEXT'); continue; }
    const targetTaboo = matchTaboo(target.text ?? '', [...TABOO, REPLY_TABOO]);
    if (targetTaboo) { drop(`цель под запретом (${targetTaboo})`); continue; }

    const common = commonReasons(text);
    if (common) { drop(common); continue; }
    if (EMPTY_REPLY.test(text)) { drop('реплай без содержания'); continue; }
    const replyTaboo = matchTaboo(text, [REPLY_TABOO]);
    if (replyTaboo) { drop(`стоп-лист: ${replyTaboo}`); continue; }

    // Цифры в реплае допустимы только если они уже звучали в обсуждении.
    const source = needsSource(text);
    if (source) {
      const numbers = text.match(/\d[\d\s.,]*/g) ?? [];
      const grounded = numbers.every((n) => contextBlob.includes(n.trim()));
      const historical = /\b1[6-9]\d{2}\b/.test(text) && source === 'современная дата';
      if (!grounded && !historical) { drop(`${source} без опоры на CONTEXT`); continue; }
    }

    const dup = isDuplicate(text);
    if (dup) { drop(dup); continue; }

    const risky = matchTaboo(text, [FIRST_PERSON_SOFT]) ? 'med' : (r.risk === 'med' ? 'med' : 'low');
    seen.push(text);
    kept.replies.push({ ...r, text, risk: risky, target_id: target.id, target_user: target.username });
  }

  for (const p of output.posts ?? []) {
    const text = (p.text ?? '').trim();
    const drop = (reason) => dropped.push({ text, reason: `post: ${reason}` });

    const common = commonReasons(text);
    if (common) { drop(common); continue; }

    const source = needsSource(text);
    if (source) {
      const url = (p.source_url ?? '').trim();
      // Историческая дата до 1991 — общеизвестная фактура (формат «история и топонимика»),
      // на неё пермалинка из CONTEXT не бывает. Деньги и статистика — только с источником.
      const historicalOnly = source === 'современная дата' && !RECENT_YEAR.test(text);
      if (!url && !historicalOnly) { drop(`${source} без source_url`); continue; }
      if (url && !url.startsWith('http')) { drop('source_url не ссылка'); continue; }
    }

    const dup = isDuplicate(text);
    if (dup) { drop(dup); continue; }

    seen.push(text);
    kept.posts.push({ ...p, text });
  }

  // reject rate считаем только по тому, что модель реально предложила:
  // её собственный dropped — это работа самопроверки, а не брак.
  const submitted = (output.replies?.length ?? 0) + (output.posts?.length ?? 0);
  const keptCount = kept.replies.length + kept.posts.length;
  const rejected = submitted - keptCount;
  return {
    ...kept,
    dropped,
    stats: {
      submitted,
      kept: keptCount,
      rejected,
      modelDropped: output.dropped?.length ?? 0,
      rejectRate: submitted ? rejected / submitted : 0,
    },
  };
}

/** Точечная проверка одного текста — для правки из пульта. */
export function inspectText(text) {
  return commonReasons(text);
}

/**
 * Фильтр целей на этапе сбора: не тратим токены на посты, под которыми нельзя отвечать.
 * PERSONAL здесь намеренно не проверяем — у живых людей личный опыт в постах это норма
 * и отличная цель для реплая; запрет касается только наших собственных текстов.
 */
export function targetAllowed(text) {
  return !matchTaboo(text ?? '', [...TABOO, REPLY_TABOO]);
}
