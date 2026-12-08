/** ISO-Kalenderwochen, durchgängig in UTC, damit die Zeitzone die KW nicht verschiebt. */

export function fromYMD(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return { year: isoYear, week };
}

export function fromDate(date) {
  return fromYMD(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function todayWeek(now = new Date()) {
  return fromDate(now);
}

export function weekDate(year, week, isoWeekday) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - (jan4Day - 1) + (week - 1) * 7 + (isoWeekday - 1));
  return monday;
}

export function ymd(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function weeksInYear(year) {
  return fromYMD(year, 12, 28).week;
}

export function addWeeks(week, n) {
  const monday = weekDate(week.year, week.week, 1);
  monday.setUTCDate(monday.getUTCDate() + n * 7);
  return fromYMD(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate());
}

export function addDays(isoDate, n) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + n);
  return ymd(date);
}

export function compare(a, b) {
  if (a.year !== b.year) return a.year - b.year;
  return a.week - b.week;
}

export function same(a, b) {
  return a.year === b.year && a.week === b.week;
}

export function key(week) {
  return `${week.year}-W${String(week.week).padStart(2, "0")}`;
}

export function weekDistance(from, to) {
  if (compare(to, from) < 0) return null;
  let n = 0;
  let cursor = from;
  let guard = 0;
  while (compare(cursor, to) < 0 && guard < 800) {
    cursor = addWeeks(cursor, 1);
    n += 1;
    guard += 1;
  }
  return n;
}

/** Beide Wochen eingeschlossen. KW 50 bis KW 53 sind 4 Wochen. */
export function inclusiveWeeks(from, to) {
  const distance = weekDistance(from, to);
  if (distance == null) return null;
  return distance + 1;
}

export function formatWeek(week, withYear = true) {
  if (!withYear) return String(week.week);
  return `${week.week}/${String(week.year).slice(2)}`;
}

export function formatLong(week) {
  return `KW ${week.week}/${week.year}`;
}
