import test from 'node:test';
import assert from 'node:assert/strict';
import { screen, similarity, targetAllowed } from '../src/guardrails.js';

const items = [
  { id: '1', permalink: 'https://threads.net/@almaty/post/1', text: 'Опять смог висит над городом, дышать нечем. Кто-нибудь знает, почему зимой хуже?' },
  { id: '2', permalink: 'https://threads.net/@almaty/post/2', text: 'Аренда однушки в Медеуском 350 000 в месяц, это нормально вообще?' },
  { id: '3', permalink: 'https://threads.net/@almaty/post/3', text: 'Сегодня опять митинг у акимата, власти молчат про застройку предгорий' },
];

const reply = (over = {}) => ({
  target_url: items[0].permalink,
  why: 'можно добавить механизм',
  risk: 'low',
  text: 'Смог зимой держится не из-за печек как таковых, а из-за инверсии: холодный воздух ложится на дно котловины, тёплый накрывает сверху, и вертикального перемешивания просто нет. Летом при том же объёме выбросов воздух уносит вверх.',
  ...over,
});

const post = (over = {}) => ({
  hook: 'Аль-Фараби проектировали под другой город',
  format: 'объяснение',
  source_url: '',
  verify: '',
  text: 'Аль-Фараби проектировали как обход города, а не как магистраль внутри застройки. Пока южнее неё почти ничего не было, схема работала. Сейчас поток идёт не по ней, а через неё — с юга на север и обратно.',
  ...over,
});

test('чистый реплай проходит', () => {
  const r = screen({ replies: [reply()], posts: [] }, { items, recent: [] });
  assert.equal(r.replies.length, 1);
  assert.equal(r.replies[0].target_id, '1');
  assert.equal(r.stats.rejected, 0);
});

test('личный опыт отбраковывается', () => {
  const texts = [
    'Вчера заметил, что смог стал плотнее — стоял на Аль-Фараби и ничего не видел дальше двух кварталов, инверсия в этом году особенно тяжёлая штука.',
    'Мой сосед рассказывал, что в его дворе снесли последние тополя, а на их месте теперь парковка — так во всём районе происходит последние годы.',
    'Когда я снимал квартиру в Медеуском, разница в цене с Алмалинским была заметная, и объяснялась она вовсе не близостью к горам.',
  ];
  for (const text of texts) {
    const r = screen({ replies: [reply({ text })], posts: [] }, { items, recent: [] });
    assert.equal(r.replies.length, 0, text.slice(0, 30));
    assert.match(r.dropped.at(-1).reason, /личный опыт/);
  }
});

test('политика и трагедии не проходят', () => {
  const r = screen({
    replies: [],
    posts: [
      post({ text: 'Застройку предгорий обсуждают давно, но решение принимает акимат, а не горожане, и депутаты тут ничего не меняют по существу вопроса.' }),
      post({ text: 'После ДТП на Саина снова заговорили о выделенных полосах, хотя обсуждать надо было раньше, ещё до расширения самой улицы в прошлом году.' }),
    ],
  }, { items, recent: [] });
  assert.equal(r.posts.length, 0);
  assert.equal(r.dropped.length, 2);
});

test('цифры без источника не проходят, с источником — проходят', () => {
  const withMoney = 'Средняя аренда однушки в Алматы сейчас около 250 000 тенге, в Астане — заметно ниже, и разрыв держится второй год подряд без явных признаков сближения.';
  const bad = screen({ replies: [], posts: [post({ text: withMoney })] }, { items, recent: [] });
  assert.equal(bad.posts.length, 0);
  assert.match(bad.dropped[0].reason, /без source_url/);

  const good = screen({ replies: [], posts: [post({ text: withMoney, source_url: 'https://krisha.kz/analytics' })] }, { items, recent: [] });
  assert.equal(good.posts.length, 1);
});

test('историческая дата допустима без источника, современная — нет', () => {
  const history = post({ text: 'Землетрясение 1887 года снесло почти весь кирпичный Верный, а деревянные дома устояли. Именно поэтому Кафедральный собор строили из дерева — и он пережил следующий толчок.' });
  assert.equal(screen({ replies: [], posts: [history] }, { items, recent: [] }).posts.length, 1);

  const modern = post({ text: 'Программа замены общественного транспорта идёт с 2019 года, и по срокам она уже сдвигалась несколько раз, что для города такого размера довольно обычная история.' });
  assert.equal(screen({ replies: [], posts: [modern] }, { items, recent: [] }).posts.length, 0);
});

test('цифра в реплае допустима, если она уже звучала в обсуждении', () => {
  const grounded = reply({
    target_url: items[1].permalink,
    text: 'Цифра 350 000 в Медеуском объясняется не близостью к горам, а тем, что там мало новых домов: предложение почти не растёт, а спрос на «повыше и потише» стабильный. В Алмалинском фонд больше, поэтому и разброс шире.',
  });
  assert.equal(screen({ replies: [grounded], posts: [] }, { items, recent: [] }).replies.length, 1);

  const invented = reply({
    target_url: items[1].permalink,
    text: 'В Медеуском аренда выросла на 47 процентов за год, а в Ауэзовском осталась почти прежней — разрыв между районами продолжает увеличиваться каждый сезон.',
  });
  assert.equal(screen({ replies: [invented], posts: [] }, { items, recent: [] }).replies.length, 0);
});

test('цель под запретом отсекается вместе с реплаем', () => {
  const r = screen({ replies: [reply({ target_url: items[2].permalink })], posts: [] }, { items, recent: [] });
  assert.equal(r.replies.length, 0);
  assert.match(r.dropped[0].reason, /цель под запретом/);
});

test('выдуманный target_url отсекается', () => {
  const r = screen({ replies: [reply({ target_url: 'https://threads.net/@kto-to/post/999' })], posts: [] }, { items, recent: [] });
  assert.equal(r.replies.length, 0);
  assert.match(r.dropped[0].reason, /не из CONTEXT/);
});

test('пустой реплай и превышение длины', () => {
  const r = screen({
    replies: [reply({ text: 'Согласен! 🙌' }), reply({ text: 'а'.repeat(460) })],
    posts: [],
  }, { items, recent: [] });
  assert.equal(r.replies.length, 0);
  assert.equal(r.dropped.length, 2);
});

test('дубль с RECENT не проходит', () => {
  const r = screen({ replies: [reply()], posts: [] }, { items, recent: [reply().text] });
  assert.equal(r.replies.length, 0);
  assert.match(r.dropped[0].reason, /дубль/);
});

test('similarity различает похожее и разное', () => {
  assert.ok(similarity('смог зимой держится из-за температурной инверсии', 'зимой смог держится из-за инверсии температурной') > 0.6);
  assert.ok(similarity('апорт исчез из-за смены сортов и застройки садов', 'каток на Медеу заливают горной водой') < 0.1);
});

test('targetAllowed пропускает личный опыт других людей', () => {
  assert.ok(targetAllowed('Вчера стоял в пробке на Аль-Фараби два часа, это уже невозможно'));
  assert.ok(!targetAllowed('Опять митинг у акимата, власти молчат'));
});

test('reject rate считается по предложенному, а не по самопроверке модели', () => {
  const r = screen({
    replies: [reply(), reply({ text: 'Согласен! 🙌' })],
    posts: [],
    dropped: [{ text: 'что-то своё', reason: 'самопроверка' }],
  }, { items, recent: [] });
  assert.equal(r.stats.submitted, 2);
  assert.equal(r.stats.rejected, 1);
  assert.equal(r.stats.modelDropped, 1);
  assert.equal(r.stats.rejectRate, 0.5);
});
