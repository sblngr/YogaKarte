import { addWeeks, compare, fromYMD, weekDate, weeksInYear, ymd } from "./isoWeek.js";

/** Namen und Einzeltermine: laufendes Kalenderjahr plus das vorausgehende volle Jahr. */
export function nameKeepFromYear(nowYear) {
  return nowYear - 1;
}

export function namesKeptForWeek(week, nowYear) {
  return week.year >= nameKeepFromYear(nowYear);
}

/** Teilnehmerlisten dürfen nur etwa 2 Monate rückwirkend geändert werden. */
export function weekEditable(week, now = new Date()) {
  const monday = weekDate(week.year, week.week, 1);
  const cutoff = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 2, now.getDate()));
  return monday.getTime() >= cutoff.getTime();
}

export function sessionKey(year, week, slotId) {
  return `${year}|${week}|${slotId}`;
}

function bumpCount(map, year, week, slotId, field, by = 1) {
  const id = sessionKey(year, week, slotId);
  const row = map.get(id) || { year, week, slotId, participants: 0, trials: 0 };
  row[field] += by;
  map.set(id, row);
}

/** Verdichtet ältere Jahre auf Tageszahlen und entfernt Einzeltermine. */
export function applyRetention(state, nowYear) {
  const keepFrom = nameKeepFromYear(nowYear);
  const next = {
    ...state,
    attendances: [...state.attendances],
    trials: [...(state.trials || [])],
    sessionCounts: [...(state.sessionCounts || [])],
    closedSessions: [...(state.closedSessions || [])],
  };
  const map = new Map(next.sessionCounts.map((row) => [sessionKey(row.year, row.week, row.slotId), { ...row }]));

  const oldAttendances = [];
  const keptAttendances = [];
  for (const item of next.attendances) {
    if (item.year < keepFrom && !item.pendingNext) {
      oldAttendances.push(item);
      bumpCount(map, item.year, item.week, item.slotId, "participants");
    } else keptAttendances.push(item);
  }
  next.attendances = keptAttendances;

  const keptTrials = [];
  for (const item of next.trials) {
    if (item.year < keepFrom) bumpCount(map, item.year, item.week, item.slotId, "trials");
    else keptTrials.push(item);
  }
  next.trials = keptTrials;
  next.sessionCounts = [...map.values()].sort((a, b) => a.year - b.year || a.week - b.week || String(a.slotId).localeCompare(String(b.slotId)));
  return next;
}

export function sessionParticipantCount(state, year, week, slotId) {
  const live = state.attendances.filter(
    (item) => item.year === year && item.week === week && item.slotId === slotId && !item.pendingNext,
  ).length;
  const stored = (state.sessionCounts || []).find((row) => row.year === year && row.week === week && row.slotId === slotId);
  if (stored) return Math.max(stored.participants, live);
  return live;
}

export function sessionTrialCount(state, year, week, slotId) {
  const live = (state.trials || []).filter((item) => item.year === year && item.week === week && item.slotId === slotId).length;
  if (live) return live;
  return (state.sessionCounts || []).find((row) => row.year === year && row.week === week && row.slotId === slotId)?.trials || 0;
}

export function cardHistoryDetail(card, nowYear) {
  return card.startYear >= nameKeepFromYear(nowYear);
}

export function isoFromLocalDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function weekFromLocalDate(date = new Date()) {
  return fromYMD(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function weeksBetweenInclusive(from, to) {
  if (compare(to, from) < 0) return 0;
  let n = 1;
  let cursor = from;
  let guard = 0;
  while (compare(cursor, to) < 0 && guard < 800) {
    cursor = addWeeks(cursor, 1);
    n += 1;
    guard += 1;
  }
  return n;
}

export { weeksInYear, ymd, weekDate };
