import { compare } from "./isoWeek.js";
import { anzahlKw, compareFirstName, evaluateCard, successorOf } from "./model.js";

export function yearsInState(state) {
  const years = new Set();
  for (const card of state.cards) years.add(card.startYear);
  for (const person of state.participants) years.add(person.startYear);
  for (const item of state.ausfall) if (!item.slotId) years.add(item.year);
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

export function averageAttendance(state, year) {
  const sessions = new Map();
  for (const item of state.attendances) {
    if (item.year !== year) continue;
    const id = `${item.week}|${item.slotId}`;
    sessions.set(id, { slotId: item.slotId, count: (sessions.get(id)?.count || 0) + 1 });
  }
  for (const item of state.closedSessions || []) {
    const id = `${item.week}|${item.slotId}`;
    if (item.year === year && !sessions.has(id)) sessions.set(id, { slotId: item.slotId, count: 0 });
  }
  for (const item of state.ausfall) {
    if (item.year !== year) continue;
    for (const [id, session] of sessions) {
      if (id.startsWith(`${item.week}|`) && (!item.slotId || item.slotId === session.slotId)) sessions.delete(id);
    }
  }
  const all = [...sessions.values()];
  if (!all.length) return null;
  const mean = (list) => Math.round((list.reduce((sum, item) => sum + item.count, 0) / list.length) * 10) / 10;
  const bySlot = state.settings.slots
    .map((slot) => ({ slot, list: all.filter((item) => item.slotId === slot.id) }))
    .filter((row) => row.list.length)
    .map((row) => ({ slot: row.slot, average: mean(row.list), sessions: row.list.length }));
  return { average: mean(all), sessions: all.length, bySlot };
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
