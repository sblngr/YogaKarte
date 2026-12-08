import { compare } from "./isoWeek.js";
import { anzahlKw, evaluateCard, successorOf } from "./model.js";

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

export function newcomers(state, year) {
  return state.participants
    .filter((person) => person.startYear === year)
    .slice()
    .sort((a, b) => `${a.lastName}${a.firstName}`.localeCompare(`${b.lastName}${b.firstName}`, "de"));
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
  return rows.sort((a, b) => (a.week ?? 99) - (b.week ?? 99) || a.person.lastName.localeCompare(b.person.lastName, "de"));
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
      const byName = `${pa?.lastName || ""} ${pa?.firstName || ""}`.localeCompare(`${pb?.lastName || ""} ${pb?.firstName || ""}`, "de");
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
