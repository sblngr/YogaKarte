import assert from "node:assert/strict";
import test from "node:test";
import { emptyState, setTrialCount } from "../js/model.js";
import { applyRetention, namesKeptForWeek, weekEditable } from "../js/retention.js";
import { averageAttendance, overallStats, trialStats } from "../js/stats.js";

test("Namen bleiben für laufendes und vorausgehendes Jahr", () => {
  assert.equal(namesKeptForWeek({ year: 2026, week: 1 }, 2026), true);
  assert.equal(namesKeptForWeek({ year: 2025, week: 52 }, 2026), true);
  assert.equal(namesKeptForWeek({ year: 2024, week: 1 }, 2026), false);
});

test("Bearbeiten ist nur etwa zwei Monate rückwirkend möglich", () => {
  const now = new Date(2026, 11, 11);
  assert.equal(weekEditable({ year: 2026, week: 50 }, now), true);
  assert.equal(weekEditable({ year: 2026, week: 41 }, now), false);
  assert.equal(weekEditable({ year: 2026, week: 42 }, now), true);
});

test("Ältere Termine werden auf Tageszahlen verdichtet", () => {
  let state = emptyState();
  state.attendances.push(
    { id: "a1", cardId: "c", slotId: "slot-mi", year: 2024, week: 10, date: "2024-03-06", pendingNext: false },
    { id: "a2", cardId: "c", slotId: "slot-mi", year: 2024, week: 10, date: "2024-03-06", pendingNext: false },
    { id: "a3", cardId: "c", slotId: "slot-mi", year: 2025, week: 10, date: "2025-03-05", pendingNext: false },
  );
  state = setTrialCount(state, { year: 2024, week: 10 }, "slot-mi", 3, "2024-03-06");
  const pruned = applyRetention(state, 2026);
  assert.equal(pruned.attendances.length, 1);
  assert.equal(pruned.attendances[0].year, 2025);
  assert.equal(pruned.trials.length, 0);
  const row = pruned.sessionCounts.find((item) => item.year === 2024 && item.week === 10 && item.slotId === "slot-mi");
  assert.equal(row.participants, 2);
  assert.equal(row.trials, 3);
  const avg = averageAttendance(pruned, 2024);
  assert.equal(avg.average, 2);
  assert.equal(trialStats(pruned, 2024).total, 3);
});

test("Gesamtstatistik zählt Personen, Verweildauer und Karten", () => {
  const state = emptyState();
  state.participants.push(
    { id: "p1", firstName: "Ada", lastName: "A.", deleted: true, deletedAt: "2026-06-01", startYear: 2026, startWeek: 10, archived: true, payment: "lastschrift", rhythm: "garnicht" },
    { id: "p2", firstName: "Bea", lastName: "Berger", deleted: false, startYear: 2026, startWeek: 20, archived: false, payment: "bar", rhythm: "mi" },
  );
  state.cards.push(
    { id: "c1", participantId: "p1", startYear: 2026, startWeek: 10, pauses: [], cancelled: null, deferredCancellation: null, closed: { reason: "ended", successorId: null, byDelete: true, at: { year: 2026, week: 22 } } },
    { id: "c2", participantId: "p2", startYear: 2026, startWeek: 20, pauses: [], cancelled: null, deferredCancellation: null, closed: null },
    { id: "c3", participantId: "p2", startYear: 2025, startWeek: 40, pauses: [], cancelled: null, deferredCancellation: null, closed: { reason: "renewed", successorId: "c2" } },
  );
  const stats = overallStats(state, { year: 2026, week: 50 });
  assert.equal(stats.people, 2);
  assert.equal(stats.cardsPerPerson, 1.5);
  assert.ok(stats.stayWeeks > 0);
});
