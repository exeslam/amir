import { config } from './config.js';

const parts = (date) => {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const out = {};
  for (const p of fmt.formatToParts(date)) out[p.type] = p.value;
  return out;
};

/** Смещение Алматы от UTC в минутах на данный момент (сейчас +05:00 круглый год). */
export function offsetMinutes(date = new Date()) {
  const p = parts(date);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour === 24 ? 0 : +p.hour, +p.minute);
  const flooredUtc = Math.floor(date.getTime() / 60000) * 60000;
  return Math.round((asUtc - flooredUtc) / 60000);
}

/** YYYY-MM-DD по Алматы — ключ суточного прогона. */
export function localDay(date = new Date()) {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function localHour(date = new Date()) {
  const h = +parts(date).hour;
  return h === 24 ? 0 : h;
}

/** Минуты от полуночи по Алматы — координата на шкале эфира. */
export function localMinutes(date = new Date()) {
  const p = parts(date);
  return (+p.hour === 24 ? 0 : +p.hour) * 60 + +p.minute;
}

export function localClock(date = new Date()) {
  const p = parts(date);
  return `${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

export function formatLocal(date = new Date()) {
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Момент времени по локальным дате/часу/минуте Алматы. */
export function atLocal(day, hour, minute = 0) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hour, minute));
  const off = offsetMinutes(guess);
  return new Date(guess.getTime() - off * 60000);
}

export function inWindow(date = new Date()) {
  const h = localHour(date);
  return h >= config.windowStartHour && h < config.windowEndHour;
}
