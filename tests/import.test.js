import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { inclusiveWeeks } from "../js/isoWeek.js";
import { importSheets } from "../js/importExcel.js";
import { emptyState, successorOf, visibleParticipants } from "../js/model.js";
import { droppedWeeks } from "../js/stats.js";
import { readWorkbook } from "../js/xlsxRead.js";

test("Excel-Zeilen werden ohne einzelne Termine übernommen", () => {
  const sheets = {
    Laufzeiten: [
      { row: 1, cells: { A: "Vorname", B: "Name", C: "Start", G: "besuchte Stunden", I: "Mi", J: "Do", K: "?", L: "--" } },
      { row: 2, cells: { A: "Carolin", B: "Test", C: "40/25", G: 4, H: "Pause 50/25 - 2/26", I: "x", N: "KW/Jahr", O: 53 } },
      { row: 3, cells: { N: "Urlaub", O: "1, 23" } },
    ],
    25: [
      { row: 1, cells: { A: "Vorname", B: "Name", C: "Start", G: "besuchte Stunden", I: "neu" } },
      { row: 2, cells: { A: "Ada", B: "Muster", C: "4", G: 9, H: "Pause 8-15", I: "39", L: "Urlaub", M: "24" } },
      { row: 3, cells: { A: "Ada", B: "Muster", C: "39", G: 10, I: "2" } },
    ],
    22: [
      { row: 1, cells: { A: "Vorname", B: "Name", C: "Start", E: "Ende regulär", J: "neu" } },
      { row: 2, cells: { A: "Claudia", B: "Dötzer", C: "10", H: 2, I: "gekündigt" } },
    ],
  };
  const result = importSheets(emptyState(), sheets);
  assert.equal(result.state.attendances.length, 0);
  assert.equal(result.summary.cards, 4);
  const carolin = result.state.participants.find((person) => person.firstName === "Carolin");
  assert.equal(carolin.rhythm, "mi");
  assert.equal(carolin.archived, false);
  const open = result.state.cards.find((card) => card.participantId === carolin.id);
  assert.equal(open.startYear, 2025);
  assert.equal(open.startWeek, 40);
  assert.equal(open.recordedVisits, 4);
  assert.equal(open.closed, null);
  assert.equal(open.pauses[0].weeks, inclusiveWeeks({ year: 2025, week: 50 }, { year: 2026, week: 2 }));
  const ada = result.state.cards.filter((card) => card.startYear === 2025);
  const first = ada.find((card) => card.startWeek === 4);
  assert.equal(first.pauses[0].weeks, 8);
  assert.equal(first.closed.successorStart.week, 39);
  assert.equal(successorOf(result.state, first).startWeek, 39);
  assert.equal(ada.find((card) => card.startWeek === 39).closed.successorStart.year, 2026);
  const claudia = result.state.participants.find((person) => person.lastName === "Dötzer");
  assert.equal(claudia.archived, true);
  const old = result.state.cards.find((card) => card.participantId === claudia.id);
  assert.equal(old.recordedVisits, 2);
  assert.equal(old.cancelled.year, 2022);
  assert.equal(old.closed.reason, "ended");
  assert.deepEqual(droppedWeeks(result.state, 2026).map((item) => item.week), [1, 23]);
  assert.equal(visibleParticipants(result.state, { year: 2026, week: 50 }).some((row) => row.person.firstName === "Claudia"), false);
});

const workbookPath = "/Volumes/Samsung_T5/yoga/Laufzeiten Verträge.xlsx";

test("die vorliegende Excel-Datei ab 2022", { skip: !existsSync(workbookPath) }, async () => {
  const sheets = await readWorkbook(readFileSync(workbookPath));
  const result = importSheets(emptyState(), sheets);
  assert.equal(result.state.attendances.length, 0);
  assert.equal(result.summary.open, 37);
  assert.equal(result.summary.cards, 422);
  const carolin = result.state.cards.find((card) => card.note && card.note.includes("40/26"));
  assert.equal(carolin.startWeek, 40);
  assert.equal(carolin.startYear, 2025);
  assert.equal(carolin.closed, null);
  const claudia = result.state.participants.find((person) => person.firstName === "Claudia" && person.lastName === "Dötzer");
  const closed = result.state.cards.find((card) => card.participantId === claudia.id && card.startYear === 2022);
  assert.equal(closed.recordedVisits, 2);
  assert.equal(closed.cancelled.year, 2022);
  assert.ok(result.state.participants.some((person) => person.archived));
  assert.equal(visibleParticipants(result.state, { year: 2026, week: 50 }).length, 37);
});
