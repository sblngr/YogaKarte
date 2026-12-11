import { compare, fromYMD } from "./isoWeek.js";
import { anzahlKw, compareFirstName, evaluateCard, successorOf } from "./model.js";
import { sessionKey, weeksBetweenInclusive, weekFromLocalDate } from "./retention.js";

export function yearsInState(state) {
  const years = new Set();
  for (const card of state.cards) years.add(card.startYear);
  for (const person of state.participants) years.add(person.startYear);
  for (const item of state.ausfall) if (!item.slotId) years.add(item.year);
  for (const item of state.attendances) years.add(item.year);
  for (const item of state.sessionCounts || []) years.add(item.year);
  for (const item of state.trials || []) years.add(item.year);
  for (const card of state.cards) {
    if (card.cancelled) years.add(card.cancelled.year);
    if (card.deferredCancellation) years.add(card.deferredCancellation.year);
  }
  return [...years].sort((a, b) => b - a);
}

export function soldCards(state, year) {
  return state.cards.filter((card) => card.startYear === year);
}

export function redemptionRows(state, year) {
  return state.cards
    .filter((card) => card.startYear === year)
    .map((card) => ({ card, successor: successorOf(state, card), weeks: anzahlKw(card, successorOf(state, card)) }))
    .filter((row) => row.weeks != null);
}

export function averageRedemption(state, year) {
  const rows = redemptionRows(state, year);
  if (!rows.length) return null;
  const sum = rows.reduce((total, row) => total + row.weeks, 0);
  return { average: Math.round((sum / rows.length) * 10) / 10, count: rows.length };
}

function sessionMap(state, year) {
  const sessions = new Map();
  const livePeople = new Set();
  const liveTrials = new Set();
  for (const item of state.attendances) {
    if (item.year !== year || item.pendingNext) continue;
    const id = sessionKey(item.year, item.week, item.slotId);
    livePeople.add(id);
    const row = sessions.get(id) || { year: item.year, week: item.week, slotId: item.slotId, count: 0, trials: 0 };
    row.count += 1;
    sessions.set(id, row);
  }
  for (const item of state.trials || []) {
    if (item.year !== year) continue;
    const id = sessionKey(item.year, item.week, item.slotId);
    liveTrials.add(id);
    const row = sessions.get(id) || { year: item.year, week: item.week, slotId: item.slotId, count: 0, trials: 0 };
    row.trials += 1;
    sessions.set(id, row);
  }
  for (const item of state.sessionCounts || []) {
    if (item.year !== year) continue;
    const id = sessionKey(item.year, item.week, item.slotId);
    const row = sessions.get(id) || { year: item.year, week: item.week, slotId: item.slotId, count: 0, trials: 0 };
    if (!livePeople.has(id)) row.count = item.participants || 0;
    if (!liveTrials.has(id)) row.trials = item.trials || 0;
    sessions.set(id, row);
  }
  for (const item of state.closedSessions || []) {
    if (item.year !== year) continue;
    const id = sessionKey(item.year, item.week, item.slotId);
    if (!sessions.has(id)) sessions.set(id, { year: item.year, week: item.week, slotId: item.slotId, count: 0, trials: 0 });
  }
  for (const item of state.ausfall) {
    if (item.year !== year) continue;
    for (const [id, session] of sessions) {
      if (session.week === item.week && (!item.slotId || item.slotId === session.slotId)) sessions.delete(id);
    }
  }
  return sessions;
}

export function averageAttendance(state, year) {
  const all = [...sessionMap(state, year).values()];
  if (!all.length) return null;
  const mean = (list, field) => Math.round((list.reduce((sum, item) => sum + item[field], 0) / list.length) * 10) / 10;
  const bySlot = state.settings.slots
    .map((slot) => ({ slot, list: all.filter((item) => item.slotId === slot.id) }))
    .filter((row) => row.list.length)
    .map((row) => ({ slot: row.slot, average: mean(row.list, "count"), sessions: row.list.length }));
  return { average: mean(all, "count"), sessions: all.length, bySlot };
}

export function attendanceRows(state, year) {
  return [...sessionMap(state, year).values()]
    .slice()
    .sort((a, b) => a.week - b.week || String(a.slotId).localeCompare(String(b.slotId)));
}

export function trialStats(state, year) {
  const rows = attendanceRows(state, year).filter((row) => row.trials > 0);
  const total = rows.reduce((sum, row) => sum + row.trials, 0);
  return { total, rows };
}

export function newcomers(state, year) {
  return state.participants
    .filter((person) => person.startYear === year)
    .slice()
    .sort(compareFirstName);
}

export function cancellations(state, year) {
  const rows = [];
  for (const card of state.cards) {
    const person = state.participants.find((item) => item.id === card.participantId);
    if (!person) continue;
    if (card.cancelled?.year === year) {
      rows.push({ person, card, week: card.cancelled.week, year: card.cancelled.year });
    } else if (card.deferredCancellation?.year === year && !card.closed?.successorId) {
      rows.push({ person, card, week: card.deferredCancellation.week, year: card.deferredCancellation.year });
    }
  }
  return rows.sort((a, b) => compareFirstName(a.person, b.person) || (a.week ?? 99) - (b.week ?? 99));
}

export function droppedWeeks(state, year) {
  return state.ausfall
    .filter((item) => !item.slotId && item.year === year)
    .slice()
    .sort((a, b) => a.week - b.week);
}

export function finishedCards(state, year, asOf) {
  return state.cards
    .filter((card) => card.startYear === year)
    .filter((card) => card.closed || evaluateCard(state, card, asOf).phase === "endedNoCharge")
    .slice()
    .sort((a, b) => {
      const pa = state.participants.find((item) => item.id === a.participantId);
      const pb = state.participants.find((item) => item.id === b.participantId);
      const byName = compareFirstName(pa || { firstName: "", lastName: "" }, pb || { firstName: "", lastName: "" });
      if (byName) return byName;
      return compare({ year: a.startYear, week: a.startWeek }, { year: b.startYear, week: b.startWeek });
    });
}

export function isFirstCard(state, card) {
  const cards = state.cards
    .filter((item) => item.participantId === card.participantId)
    .slice()
    .sort((a, b) => compare({ year: a.startYear, week: a.startWeek }, { year: b.startYear, week: b.startWeek }) || a.id.localeCompare(b.id));
  return cards[0]?.id === card.id;
}

function personEndWeek(state, person, asOf) {
  if (person.deletedAt) {
    const [y, m, d] = person.deletedAt.split("-").map(Number);
    return fromYMD(y, m, d);
  }
  const cards = state.cards.filter((card) => card.participantId === person.id);
  let last = { year: person.startYear, week: person.startWeek };
  for (const card of cards) {
    const start = { year: card.startYear, week: card.startWeek };
    if (compare(start, last) > 0) last = start;
    if (card.closed?.at && compare(card.closed.at, last) > 0) last = card.closed.at;
    const successor = successorOf(state, card);
    if (successor) {
      const before = { year: successor.startYear, week: successor.startWeek };
      if (compare(before, last) > 0) last = before;
    } else if (card.cancelled && compare({ year: card.cancelled.year, week: card.cancelled.week }, last) > 0) {
      last = { year: card.cancelled.year, week: card.cancelled.week };
    }
  }
  for (const item of state.attendances) {
    const card = state.cards.find((entry) => entry.id === item.cardId);
    if (!card || card.participantId !== person.id) continue;
    const point = { year: item.year, week: item.week };
    if (compare(point, last) > 0) last = point;
  }
  if (!person.archived && !person.deleted) {
    if (compare(asOf, last) > 0) last = asOf;
  }
  return last;
}

export function overallStats(state, asOf = weekFromLocalDate()) {
  const people = state.participants;
  if (!people.length) return { people: 0, stayWeeks: null, cardsPerPerson: null };
  const stays = people.map((person) => {
    const start = { year: person.startYear, week: person.startWeek };
    return weeksBetweenInclusive(start, personEndWeek(state, person, asOf));
  });
  const cards = people.map((person) => state.cards.filter((card) => card.participantId === person.id).length);
  const mean = (list) => Math.round((list.reduce((sum, n) => sum + n, 0) / list.length) * 10) / 10;
  return {
    people: people.length,
    stayWeeks: mean(stays),
    cardsPerPerson: mean(cards),
  };
}

export function overallAttendanceRows(state) {
  const years = yearsInState(state);
  const rows = [];
  for (const year of years) {
    for (const row of attendanceRows(state, year)) rows.push(row);
  }
  return rows.sort((a, b) => a.year - b.year || a.week - b.week || String(a.slotId).localeCompare(String(b.slotId)));
}
