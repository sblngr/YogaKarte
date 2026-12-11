import assert from "node:assert/strict";
import test from "node:test";
import { addWeeks, fromYMD, inclusiveWeeks, weeksInYear, weekDistance } from "../js/isoWeek.js";
import {
  addParticipant,
  archiveParticipant,
  cancelCard,
  closeEndedCard,
  compareFirstName,
  deleteParticipant,
  confirmPayment,
  emptyState,
  evaluateCard,
  extensionWeeks,
  excludedKeys,
  openCardFor,
  projectEnd,
  removePause,
  setPause,
  toggleAttendance,
  updateParticipant,
  renewMonthly,
  sessionClosed,
  toggleSessionClosed,
  toggleAusfall,
  paymentUndoTarget,
  undoCancellation,
  undoPayment,
  visibleParticipants,
  participantsForWeek,
} from "../js/model.js";
import { averageAttendance, averageRedemption, cancellations, droppedWeeks, newcomers, soldCards } from "../js/stats.js";
import { plainRows, workbookBytes, workbookSheets } from "../js/excel.js";

const asOf = { year: 2026, week: 20 };

function person(state, extra = {}) {
  const next = addParticipant(state, {
    firstName: extra.firstName || "Ada",
    lastName: extra.lastName || "Muster",
    payment: extra.payment || "lastschrift",
    rhythm: extra.rhythm || "mi",
    startYear: extra.year ?? 2026,
    startWeek: extra.week ?? 10,
  });
  const created = next.participants.at(-1);
  return { state: next, person: created, card: next.cards.find((card) => card.participantId === created.id) };
}

function attend(state, personId, count, start = { year: 2026, week: 10 }) {
  let next = state;
  let week = start;
  for (let i = 0; i < count; i += 1) {
    const already = next.attendances.some(
      (item) => item.slotId === "slot-mi" && item.year === week.year && item.week === week.week,
    );
    if (!already) next = toggleAttendance(next, personId, "slot-mi", week, asOf);
    week = addWeeks(week, 1);
  }
  return next;
}

test("Löschen anonymisiert die Person und behält Karten sowie Termine", () => {
  const state = emptyState();
  const built = person(state, { firstName: "Ida", lastName: "Weg" });
  built.state = attend(built.state, built.person.id, 2);
  const gone = deleteParticipant(built.state, built.person.id, asOf, "2026-05-14");
  const kept = gone.participants.find((item) => item.id === built.person.id);
  assert.equal(kept.deleted, true);
  assert.equal(kept.firstName, "Ida");
  assert.equal(kept.lastName, "W.");
  assert.equal(kept.deletedAt, "2026-05-14");
  assert.equal(kept.archived, true);
  assert.equal(gone.cards.length, 1);
  assert.equal(gone.attendances.length, 2);
  assert.equal(gone.cards[0].closed.byDelete, true);
  assert.equal(visibleParticipants(gone, asOf).length, 0);
  assert.equal(participantsForWeek(gone, { year: 2026, week: 11 }).length, 1);
  assert.equal(participantsForWeek(gone, { year: 2026, week: 20 }).length, 1);
  assert.equal(participantsForWeek(gone, { year: 2026, week: 21 }).length, 0);
});

test("Teilnehmerliste einer KW zeigt nur Personen mit Vertrag in dieser Woche", () => {
  let state = emptyState();
  const early = person(state, { firstName: "Eva", lastName: "Früh", week: 10 });
  state = early.state;
  const late = person(state, { firstName: "Lara", lastName: "Spät", week: 20 });
  state = late.state;
  assert.deepEqual(participantsForWeek(state, { year: 2026, week: 12 }).map((row) => row.person.firstName), ["Eva"]);
  assert.deepEqual(participantsForWeek(state, { year: 2026, week: 22 }).map((row) => row.person.firstName), ["Eva", "Lara"]);
  state = setPause(state, early.card.id, { startYear: 2026, startWeek: 12, weeks: 2, reason: "verletzt" }).state;
  assert.equal(participantsForWeek(state, { year: 2026, week: 12 })[0].evaluation.paused, true);
  state = deleteParticipant(state, late.person.id, { year: 2026, week: 22 }, "2026-05-27");
  assert.equal(participantsForWeek(state, { year: 2026, week: 22 }).some((row) => row.person.firstName === "Lara"), true);
  assert.equal(participantsForWeek(state, { year: 2026, week: 23 }).some((row) => row.person.firstName === "Lara"), false);
});

test("Namen stehen nach Vornamen", () => {
  const state = emptyState();
  state.settings.ready = true;
  for (const [firstName, lastName] of [["Clara", "Zorn"], ["Anna", "Müller"], ["Anna", "Adler"]]) {
    state.participants.push({ id: firstName + lastName, firstName, lastName, payment: "lastschrift", rhythm: "mi", startYear: 2026, startWeek: 10, archived: false });
    state.cards.push({ id: "c-" + firstName + lastName, participantId: firstName + lastName, startYear: 2026, startWeek: 10, pauses: [], cancelled: null, deferredCancellation: null, closed: null });
  }
  assert.deepEqual(visibleParticipants(state, { year: 2026, week: 50 }).map((row) => row.person.firstName + " " + row.person.lastName), ["Anna Adler", "Anna Müller", "Clara Zorn"]);
  assert.equal(compareFirstName({ firstName: "Änne", lastName: "A" }, { firstName: "Bea", lastName: "B" }) < 0, true);
  state.participants.find((person) => person.firstName === "Anna" && person.lastName === "Adler").rhythm = "garnicht";
  assert.deepEqual(visibleParticipants(state, { year: 2026, week: 50 }).map((row) => row.person.lastName), ["Müller", "Zorn", "Adler"]);
});

test("ISO-Wochen über den Jahreswechsel und KW 53", () => {
  assert.deepEqual(fromYMD(2026, 1, 1), { year: 2026, week: 1 });
  assert.deepEqual(fromYMD(2025, 12, 29), { year: 2026, week: 1 });
  assert.deepEqual(fromYMD(2026, 12, 31), { year: 2026, week: 53 });
  assert.deepEqual(fromYMD(2021, 1, 1), { year: 2020, week: 53 });
  assert.equal(weeksInYear(2026), 53);
  assert.equal(weeksInYear(2025), 52);
});

test("Start KW 10: Woche 18, Woche 26 und Ablauf ab KW 36", () => {
  const { state, card } = person(emptyState());
  const view = evaluateCard(state, card, { year: 2026, week: 10 });
  assert.equal(view.countedWeeks, 1);
  assert.equal(evaluateCard(state, card, { year: 2026, week: 27 }).countedWeeks, 18);
  assert.equal(evaluateCard(state, card, { year: 2026, week: 35 }).countedWeeks, 26);
  assert.equal(evaluateCard(state, card, { year: 2026, week: 35 }).phase, "active");
  const expired = evaluateCard(state, card, { year: 2026, week: 36 });
  assert.equal(expired.countedWeeks, 27);
  assert.equal(expired.phase, "chargeExpired");
  assert.equal(expired.hint, "abgelaufen");
  assert.equal(expired.renewalMarker, true);
});

test("Ausfall verschiebt 18 und 26, Überlapp mit Pause zählt einmal", () => {
  let { state, person: ada, card } = person(emptyState());
  state = toggleAusfall(state, { year: 2026, week: 12 }, null);
  card = state.cards.find((item) => item.id === card.id);
  assert.equal(evaluateCard(state, card, { year: 2026, week: 28 }).countedWeeks, 18);
  assert.equal(evaluateCard(state, card, { year: 2026, week: 36 }).countedWeeks, 26);
  state = toggleAusfall(state, { year: 2026, week: 12 }, null);
  state = toggleAusfall(state, { year: 2026, week: 26 }, null);
  const paused = setPause(state, card.id, { startYear: 2026, startWeek: 26, weeks: 7, reason: "verletzt" });
  state = paused.state;
  card = state.cards.find((item) => item.id === card.id);
  const end = projectEnd({ year: 2026, week: 10 }, excludedKeys(card, state));
  assert.equal(end.week, 42);
  assert.equal(extensionWeeks({ year: 2026, week: 10 }, end, excludedKeys(card, state)), 7);
  const during = evaluateCard(state, card, { year: 2026, week: 30 });
  assert.equal(during.paused, true);
  assert.equal(during.hint, null);
  assert.equal(during.phase, "active");
  state = attend(state, ada.id, 10);
  card = state.cards.find((item) => item.id === card.id);
  assert.equal(evaluateCard(state, card, { year: 2026, week: 30 }).phase, "active");
  assert.equal(evaluateCard(state, card, { year: 2026, week: 33 }).phase, "chargeFull");
});

test("Marker bei 8 Teilnahmen und bei der 18. Woche, Bar erst ab 9", () => {
  let built = person(emptyState(), { payment: "bar" });
  built.state = attend(built.state, built.person.id, 7);
  let card = openCardFor(built.state, built.person.id, asOf);
  assert.equal(evaluateCard(built.state, card, { year: 2026, week: 16 }).renewalMarker, false);
  assert.equal(evaluateCard(built.state, card, { year: 2026, week: 16 }).hint, null);
  built.state = attend(built.state, built.person.id, 8);
  card = openCardFor(built.state, built.person.id, asOf);
  assert.equal(evaluateCard(built.state, card, { year: 2026, week: 17 }).renewalMarker, true);
  assert.equal(evaluateCard(built.state, card, { year: 2026, week: 17 }).hint, null);
  built.state = attend(built.state, built.person.id, 9);
  card = openCardFor(built.state, built.person.id, asOf);
  assert.equal(evaluateCard(built.state, card, { year: 2026, week: 18 }).hint, "geld");
  let debit = person(emptyState(), { firstName: "Bea", lastName: "Last", payment: "lastschrift" });
  debit.state = attend(debit.state, debit.person.id, 9);
  card = openCardFor(debit.state, debit.person.id, asOf);
  assert.equal(evaluateCard(debit.state, card, { year: 2026, week: 18 }).hint, null);
  assert.equal(evaluateCard(debit.state, card, { year: 2026, week: 27 }).renewalMarker, true);
});

test("10. Teilnahme bucht ab, weitere Termine sind vorgemerkt", () => {
  let built = person(emptyState());
  built.state = attend(built.state, built.person.id, 10);
  let card = openCardFor(built.state, built.person.id, asOf);
  assert.equal(evaluateCard(built.state, card, { year: 2026, week: 19 }).phase, "chargeFull");
  assert.equal(evaluateCard(built.state, card, { year: 2026, week: 19 }).hint, "abbuchen");
  built.state = toggleAttendance(built.state, built.person.id, "slot-do", { year: 2026, week: 19 }, asOf);
  card = openCardFor(built.state, built.person.id, asOf);
  const view = evaluateCard(built.state, card, { year: 2026, week: 19 });
  assert.equal(view.attendanceCount, 10);
  assert.equal(view.pendingCount, 1);
  const paid = confirmPayment(built.state, card.id, { year: 2026, week: 19 });
  const closed = paid.cards.find((item) => item.id === card.id);
  const successor = paid.cards.find((item) => item.id === closed.closed.successorId);
  assert.equal(closed.closed.reason, "renewed");
  assert.equal(paid.attendances.filter((item) => item.cardId === successor.id).length, 1);
  const exact = person(emptyState(), { firstName: "Gita", lastName: "Zehn" });
  const exactState = confirmPayment(attend(exact.state, exact.person.id, 10), exact.card.id, { year: 2026, week: 19 });
  const exactCard = exactState.cards.find((item) => item.id === exact.card.id);
  const undone = undoPayment(exactState, exact.card.id);
  assert.equal(undone.cards.some((item) => item.id === exactCard.closed.successorId), false);
  assert.equal(undone.cards.find((item) => item.id === exact.card.id).closed, null);
});

test("eine aus der Tabelle übernommene Folgekarte ist keine Zahlungsbestätigung", () => {
  const state = emptyState();
  state.participants.push({
    id: "p1", firstName: "Nora", lastName: "Import", payment: "lastschrift", rhythm: "mi", startYear: 2025, startWeek: 10, archived: false,
  });
  state.cards.push({
    id: "old", participantId: "p1", startYear: 2025, startWeek: 10, pauses: [], cancelled: null, deferredCancellation: null,
    closed: { reason: "renewed", successorId: "open" }, imported: true, recordedVisits: 10,
  });
  state.cards.push({
    id: "open", participantId: "p1", startYear: 2026, startWeek: 2, pauses: [], cancelled: null, deferredCancellation: null,
    closed: null, imported: true, recordedVisits: 5,
  });
  assert.equal(paymentUndoTarget(state, "open"), null);
  const kept = undoPayment(state, "old");
  assert.equal(kept.cards.length, 2);
  assert.equal(kept.cards.find((card) => card.id === "old").closed.successorId, "open");
});

test("Trainingstag abschließen und zum Bearbeiten wieder öffnen", () => {
  const state = emptyState();
  const week = { year: 2026, week: 50 };
  const closed = toggleSessionClosed(state, week, "slot-mi");
  assert.equal(sessionClosed(closed, 2026, 50, "slot-mi"), true);
  assert.equal(sessionClosed(closed, 2026, 50, "slot-do"), false);
  assert.equal(sessionClosed(state, 2026, 50, "slot-mi"), false);
  const reopened = toggleSessionClosed(closed, week, "slot-mi");
  assert.equal(sessionClosed(reopened, 2026, 50, "slot-mi"), false);
  assert.equal(sessionClosed({ ...state, closedSessions: undefined }, 2026, 50, "slot-mi"), false);
});

test("Durchschnittliche Teilnehmerzahl pro Trainingstag", () => {
  const state = emptyState();
  const add = (week, slotId, n) => {
    for (let i = 0; i < n; i += 1) state.attendances.push({ id: `${week}${slotId}${i}`, cardId: "c", slotId, year: 2026, week, date: "2026-01-01", pendingNext: false });
  };
  add(10, "slot-mi", 4);
  add(10, "slot-do", 2);
  add(11, "slot-mi", 6);
  add(12, "slot-mi", 9);
  state.ausfall.push({ year: 2026, week: 12, slotId: null });
  state.closedSessions.push({ year: 2026, week: 11, slotId: "slot-do" });
  const result = averageAttendance(state, 2026);
  assert.equal(result.sessions, 4);
  assert.equal(result.average, 3);
  assert.deepEqual(result.bySlot.map((row) => [row.slot.id, row.average, row.sessions]), [["slot-mi", 5, 2], ["slot-do", 1, 2]]);
  assert.equal(averageAttendance(state, 2025), null);
});

function tableCard(recordedVisits, payment = "lastschrift") {
  const state = emptyState();
  state.participants.push({ id: "p1", firstName: "Tara", lastName: "Tabelle", payment, rhythm: "mi", startYear: 2026, startWeek: 30, archived: false });
  state.cards.push({ id: "t1", participantId: "p1", startYear: 2026, startWeek: 30, pauses: [], cancelled: null, deferredCancellation: null, closed: null, imported: true, recordedVisits });
  return state;
}

test("Nachgetragene Termine bis KW 49/2026 ändern die Anzahl aus der Tabelle nicht", () => {
  const now = { year: 2026, week: 51 };
  let state = tableCard(5);
  for (const week of [31, 33, 35]) state = toggleAttendance(state, "p1", "slot-mi", { year: 2026, week }, now);
  assert.equal(evaluateCard(state, state.cards[0], now).attendanceCount, 5);
  state = toggleAttendance(state, "p1", "slot-mi", { year: 2026, week: 50 }, now);
  assert.equal(evaluateCard(state, state.cards[0], now).attendanceCount, 6);
  for (const week of [37, 39, 41]) state = toggleAttendance(state, "p1", "slot-mi", { year: 2026, week }, now);
  assert.equal(evaluateCard(state, state.cards[0], now).attendanceCount, 7);
});

test("Volle Tabellenkarte: nachgetragene Termine bleiben auf der Karte, neue gehen auf die nächste", () => {
  const now = { year: 2026, week: 51 };
  let state = tableCard(10);
  state = toggleAttendance(state, "p1", "slot-mi", { year: 2026, week: 40 }, now);
  state = toggleAttendance(state, "p1", "slot-mi", { year: 2026, week: 50 }, now);
  const byWeek = Object.fromEntries(state.attendances.map((item) => [item.week, item.pendingNext]));
  assert.deepEqual(byWeek, { 40: false, 50: true });
  const evaluation = evaluateCard(state, state.cards[0], now);
  assert.equal(evaluation.attendanceCount, 10);
  assert.equal(evaluation.phase, "chargeFull");
});

test("Monatsvertrag bekommt keine Zahlungshinweise", () => {
  const now = { year: 2026, week: 51 };
  const state = tableCard(10, "monat");
  assert.equal(evaluateCard(state, state.cards[0], now).hint, null);
  const expired = tableCard(2, "monat");
  assert.equal(evaluateCard(expired, expired.cards[0], { year: 2027, week: 10 }).hint, null);
  const changed = updateParticipant(state, "p1", { firstName: "Tara", lastName: "Tabelle", payment: "monat", rhythm: "mi" });
  assert.equal(changed.participants[0].payment, "monat");
});

test("Monatsvertrag: volle oder abgelaufene Karte geht ohne Bestätigung in die nächste über", () => {
  let built = person(emptyState(), { payment: "monat" });
  built.state = attend(built.state, built.person.id, 10);
  const renewed = renewMonthly(built.state, asOf);
  const cards = renewed.cards.filter((card) => card.participantId === built.person.id);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].closed.reason, "renewed");
  assert.deepEqual([cards[1].startYear, cards[1].startWeek], [2026, 19]);
  assert.equal(renewMonthly(renewed, asOf), renewed);
  const expired = tableCard(2, "monat");
  const rolled = renewMonthly(expired, { year: 2027, week: 10 });
  assert.equal(rolled.cards[0].closed.reason, "expired");
  assert.equal(rolled.cards.filter((card) => !card.closed).length, 1);
  const normal = person(emptyState(), { payment: "bar" });
  normal.state = attend(normal.state, normal.person.id, 10);
  assert.equal(renewMonthly(normal.state, asOf), normal.state);
});

test("Kündigung vor dem Marker verhindert die Folgekarte", () => {
  let built = person(emptyState());
  built.state = attend(built.state, built.person.id, 3);
  built.state = cancelCard(built.state, built.card.id, { year: 2026, week: 12 }, { year: 2026, week: 12 });
  built.state = attend(built.state, built.person.id, 10);
  const card = built.state.cards.find((item) => item.id === built.card.id);
  const view = evaluateCard(built.state, card, { year: 2026, week: 20 });
  assert.equal(view.phase, "endedNoCharge");
  assert.equal(view.hint, null);
  assert.equal(confirmPayment(built.state, card.id, asOf).cards.length, 1);
});

test("Kündigung nach dem Marker liegt auf der Folgekarte", () => {
  let built = person(emptyState());
  built.state = attend(built.state, built.person.id, 8);
  built.state = cancelCard(built.state, built.card.id, { year: 2026, week: 17 }, { year: 2026, week: 17 });
  const marked = built.state.cards.find((item) => item.id === built.card.id);
  assert.equal(marked.cancelled, null);
  assert.deepEqual(marked.deferredCancellation, { year: 2026, week: 17 });
  built.state = attend(built.state, built.person.id, 10);
  const paid = confirmPayment(built.state, built.card.id, { year: 2026, week: 19 });
  const successor = paid.cards.find((item) => item.participantId === built.person.id && !item.closed);
  assert.deepEqual(successor.cancelled, { year: 2026, week: 17 });
  const cleared = undoCancellation(paid, successor.id);
  assert.equal(cleared.cards.find((item) => item.id === successor.id).cancelled, null);
});

test("Maßgeblich ist das Eingangsdatum der Kündigung", () => {
  let built = person(emptyState());
  built.state = attend(built.state, built.person.id, 8);
  const late = cancelCard(built.state, built.card.id, { year: 2026, week: 16 }, { year: 2026, week: 17 }, { date: "2026-04-15" });
  const card = late.cards.find((item) => item.id === built.card.id);
  assert.deepEqual(card.cancelled, { year: 2026, week: 16, date: "2026-04-15" });
  assert.equal(card.deferredCancellation, null);
  const after = cancelCard(built.state, built.card.id, { year: 2026, week: 17 }, { year: 2026, week: 17 }, { date: "2026-04-23" });
  assert.equal(after.cards.find((item) => item.id === built.card.id).deferredCancellation.date, "2026-04-23");
});

test("Kulanz: nach der Verlängerung trotzdem nicht verlängern", () => {
  let built = person(emptyState());
  built.state = attend(built.state, built.person.id, 8);
  built.state = cancelCard(built.state, built.card.id, { year: 2026, week: 17 }, { year: 2026, week: 17 }, { date: "2026-04-23", goodwill: true });
  const card = built.state.cards.find((item) => item.id === built.card.id);
  assert.equal(card.cancelled.goodwill, true);
  assert.equal(card.deferredCancellation, null);
  built.state = attend(built.state, built.person.id, 10);
  const view = evaluateCard(built.state, card, { year: 2026, week: 20 });
  assert.equal(view.phase, "endedNoCharge");
  assert.equal(view.hint, null);
});

test("Ungekündigt archiviert: letzte Karte ist abgelaufen, Wieder aufnehmen öffnet sie", () => {
  let built = person(emptyState());
  built.state = attend(built.state, built.person.id, 3);
  const archived = archiveParticipant(built.state, built.person.id, true);
  const card = archived.cards.find((item) => item.id === built.card.id);
  assert.equal(card.closed.reason, "expired");
  const back = archiveParticipant(archived, built.person.id, false);
  assert.equal(back.cards.find((item) => item.id === built.card.id).closed, null);
  assert.equal(visibleParticipants(back, asOf)[0].evaluation.attendanceCount, 3);
});

test("Enddatum einer Pause wird in ganze Kalenderwochen gerechnet", () => {
  assert.equal(inclusiveWeeks({ year: 2026, week: 50 }, fromYMD(2026, 12, 9)), 1);
  assert.equal(inclusiveWeeks({ year: 2026, week: 50 }, fromYMD(2027, 1, 3)), 4);
  assert.equal(inclusiveWeeks({ year: 2026, week: 50 }, fromYMD(2026, 12, 1)), null);
});

test("Beendete Kündigung kommt ins Archiv und lässt sich wieder aufnehmen", () => {
  let built = person(emptyState());
  built.state = cancelCard(built.state, built.card.id, { year: 2026, week: 12 }, { year: 2026, week: 12 });
  built.state = attend(built.state, built.person.id, 10);
  const closed = closeEndedCard(built.state, built.card.id, { year: 2026, week: 20 });
  assert.equal(closed.cards[0].closed.reason, "ended");
  assert.equal(closed.participants[0].archived, true);
  assert.equal(visibleParticipants(closed, asOf).length, 0);
  const back = archiveParticipant(closed, built.person.id, false);
  const visible = visibleParticipants(back, asOf);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].card, null);
});

test("Pause lässt sich entfernen und blockiert keine Teilnahmen davor", () => {
  let built = person(emptyState());
  const saved = setPause(built.state, built.card.id, { startYear: 2026, startWeek: 12, weeks: 4, reason: "schwanger" });
  assert.equal(saved.error, "");
  const again = setPause(saved.state, built.card.id, { startYear: 2026, startWeek: 13, weeks: 2, reason: "nochmal" });
  assert.match(again.error, /überschneidet/);
  const removed = removePause(saved.state, built.card.id, saved.state.cards[0].pauses[0].id);
  assert.equal(removed.cards[0].pauses.length, 0);
  assert.equal(weekDistance({ year: 2026, week: 2 }, { year: 2026, week: 21 }), 19);
});

test("Jahresstatistik", () => {
  let state = emptyState();
  const first = person(state, { firstName: "Cora", lastName: "Neu", year: 2026, week: 2 });
  state = attend(first.state, first.person.id, 10, { year: 2026, week: 2 });
  state = confirmPayment(state, first.card.id, { year: 2026, week: 11 });
  const second = person(state, { firstName: "Dora", lastName: "Alt", year: 2025, week: 40 });
  state = second.state;
  state = cancelCard(state, second.card.id, { year: 2025, week: 42 }, { year: 2025, week: 42 });
  state = toggleAusfall(state, { year: 2026, week: 23 }, null);
  state = toggleAusfall(state, { year: 2026, week: 23 }, "slot-mi");
  assert.equal(soldCards(state, 2026).length, 2);
  const average = averageRedemption(state, 2026);
  assert.equal(average.count, 1);
  assert.equal(average.average, weekDistance({ year: 2026, week: 2 }, state.cards.find((card) => card.closed == null && card.participantId === first.person.id).startYear === 2026
    ? { year: state.cards.find((card) => !card.closed && card.participantId === first.person.id).startYear, week: state.cards.find((card) => !card.closed && card.participantId === first.person.id).startWeek }
    : { year: 2026, week: 2 }));
  assert.equal(newcomers(state, 2026).map((item) => item.firstName).join(), "Cora");
  assert.equal(cancellations(state, 2025).length, 1);
  assert.deepEqual(droppedWeeks(state, 2026).map((item) => item.week), [23]);
});

test("Excel enthält Laufzeiten, das Jahresblatt und Statistik", () => {
  let state = emptyState();
  const built = person(state, { firstName: "Eva", lastName: "Beispiel", rhythm: "do" });
  state = attend(built.state, built.person.id, 10);
  state = confirmPayment(state, built.card.id, { year: 2026, week: 19 });
  const fresh = person(state, { firstName: "Finn", lastName: "Offen", week: 30, rhythm: "beide" });
  state = fresh.state;
  const sheets = workbookSheets(state, { year: 2026, week: 40 });
  assert.deepEqual(sheets.map((sheet) => sheet.name), ["Laufzeiten", "26", "Statistik"]);
  const laufzeiten = plainRows(sheets[0].rows);
  assert.equal(laufzeiten[0][0], "Vorname");
  assert.equal(laufzeiten[0][10], "beide Tage");
  assert.equal(laufzeiten.find((row) => row[1] === "Offen")[10], "x");
  const year = plainRows(sheets[1].rows);
  assert.equal(year[0][8], "neu");
  assert.equal(year[1][0], "Eva");
  assert.match(String(year[1][9]), /^=IF/);
  const stats = plainRows(sheets[2].rows);
  assert.equal(stats[0][1], 2026);
  assert.equal(stats[1][0], "Anzahl 10er Karten");
  assert.match(stats[1][1], /'26'!M5/);
  const bytes = workbookBytes(state, { year: 2026, week: 40 });
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), "PK");
});
