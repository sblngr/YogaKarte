import { inclusiveWeeks, weeksInYear } from "./isoWeek.js";
import { newId } from "./model.js";

const RHYTHM_HEADERS = {
  Mi: "mi",
  Do: "do",
  "?": "beide",
  "beide Tage": "beide",
  wechselnd: "beide",
  "--": "garnicht",
  "gar nicht": "garnicht",
};

const RANGE = /(?:KW\s*)?(\d{1,2})(?:\s*\/\s*(\d{2,4}))?\s*[-–—]\s*(?:KW\s*)?(\d{1,2})(?:\s*\/\s*(\d{2,4}))?/gi;

/** Übernimmt Laufzeiten und die Jahresblätter ab 2022. Es werden keine Termine erzeugt. */
export function importSheets(state, sheets) {
  const next = {
    ...state,
    participants: state.participants.map((person) => ({ ...person })),
    cards: state.cards.map((card) => ({ ...card, pauses: [...(card.pauses || [])] })),
    attendances: [...state.attendances],
    ausfall: [...state.ausfall],
    trials: [...(state.trials || [])],
    sessionCounts: [...(state.sessionCounts || [])],
    closedSessions: [...(state.closedSessions || [])],
  };
  const yearNames = Object.keys(sheets)
    .filter((name) => /^\d{2}$/.test(name) && Number(name) >= 22)
    .sort((a, b) => Number(a) - Number(b));
  const pending = [];
  for (const name of yearNames) {
    pending.push(...readSheet(next, sheets[name], 2000 + Number(name), true));
  }
  if (sheets.Laufzeiten) {
    const year = laufzeitenYear(sheets.Laufzeiten, yearNames);
    pending.push(...readSheet(next, sheets.Laufzeiten, year, false));
    addAusfall(next, sheets.Laufzeiten, year);
  }
  for (const name of yearNames) addAusfall(next, sheets[name], 2000 + Number(name));
  linkSuccessors(next, pending);
  for (const person of next.participants) {
    const cards = next.cards.filter((card) => card.participantId === person.id);
    if (!cards.length) continue;
    const earliest = cards.slice().sort((a, b) => a.startYear - b.startYear || a.startWeek - b.startWeek)[0];
    person.startYear = earliest.startYear;
    person.startWeek = earliest.startWeek;
    if (cards.some((card) => card.imported && !card.closed)) person.archived = false;
    else if (cards.some((card) => card.imported)) person.archived = !cards.some((card) => !card.closed);
  }
  const imported = next.cards.filter((card) => card.imported);
  return {
    state: next,
    summary: {
      people: new Set(imported.map((card) => card.participantId)).size,
      cards: imported.length,
      open: imported.filter((card) => !card.closed).length,
    },
  };
}

function readSheet(state, rows, defaultYear, closed) {
  const headerRow = rows.find((row) => row.cells.A === "Vorname");
  if (!headerRow) return [];
  const header = headerMap(headerRow.cells);
  const links = [];
  for (const row of rows) {
    if (row.row <= headerRow.row) continue;
    const firstName = clean(row.cells.A);
    const lastName = clean(row.cells.B);
    const start = parseWeek(row.cells[header.start], defaultYear);
    if (!firstName || !lastName || !start) continue;
    const person = ensurePerson(state, firstName, lastName, header.rhythmOf(row.cells));
    const note = noteText(row.cells, header);
    const visits = visitCount(row.cells, header);
    const card = ensureCard(state, person.id, start);
    card.imported = true;
    if (visits != null) card.recordedVisits = visits;
    if (note) card.note = note;
    card.pauses = pausesFrom(note, start);
    card.cancelled = /gekündigt/i.test(note) ? { year: start.year, week: null } : null;
    const follow = parseWeek(row.cells[header.neu], null);
    if (closed) {
      const successorStart = follow ? resolveFollow(start, follow) : null;
      card.closed = {
        reason: card.cancelled ? "ended" : successorStart ? "renewed" : "expired",
        successorId: null,
        successorStart,
      };
      if (successorStart) links.push({ card, successorStart });
    } else {
      card.closed = null;
    }
  }
  return links;
}

function headerMap(cells) {
  const columns = {};
  const rhythm = {};
  for (const [column, value] of Object.entries(cells)) {
    const label = clean(value);
    if (label === "Start") columns.start = column;
    if (label === "besuchte Stunden") columns.visits = column;
    if (label === "neu") columns.neu = column;
    if (label === "Ende regulär" || label === "mit Shutdown") columns.shutdown = true;
    if (RHYTHM_HEADERS[label]) rhythm[column] = RHYTHM_HEADERS[label];
  }
  return {
    start: columns.start || "C",
    visits: columns.visits || "",
    neu: columns.neu || "",
    shutdown: Boolean(columns.shutdown),
    rhythmOf(row) {
      let found = "";
      for (const [column, id] of Object.entries(rhythm)) {
        if (row[column] === "x") found = id;
      }
      return found;
    },
  };
}

function noteText(cells, header) {
  if (header.shutdown) {
    return [cells.H, cells.I]
      .filter((value) => value != null && value !== "" && countOf(value) == null)
      .map((value) => clean(value))
      .filter(Boolean)
      .join(" / ");
  }
  return clean(cells.H);
}

function visitCount(cells, header) {
  if (header.visits) {
    const count = countOf(cells[header.visits]);
    if (count != null) return count;
  }
  if (header.shutdown) return countOf(cells.H) ?? countOf(cells.I);
  return null;
}

function countOf(value) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 40) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

function ensurePerson(state, firstName, lastName, rhythm) {
  const key = `${firstName.toLocaleLowerCase("de")}|${lastName.toLocaleLowerCase("de")}`;
  let person = state.participants.find((item) => `${item.firstName.toLocaleLowerCase("de")}|${item.lastName.toLocaleLowerCase("de")}` === key);
  if (!person) {
    person = {
      id: newId(),
      firstName,
      lastName,
      payment: "lastschrift",
      rhythm: rhythm || "garnicht",
      startYear: 0,
      startWeek: 0,
      archived: false,
    };
    state.participants.push(person);
  } else if (rhythm) {
    person.rhythm = rhythm;
  }
  return person;
}

function ensureCard(state, participantId, start) {
  let card = state.cards.find((item) => item.participantId === participantId && item.startYear === start.year && item.startWeek === start.week);
  if (!card) {
    card = {
      id: newId(),
      participantId,
      startYear: start.year,
      startWeek: start.week,
      pauses: [],
      cancelled: null,
      deferredCancellation: null,
      closed: null,
      recordedVisits: null,
      note: "",
    };
    state.cards.push(card);
  }
  return card;
}

function linkSuccessors(state, links) {
  for (const link of links) {
    const successor = state.cards.find((card) =>
      card.participantId === link.card.participantId
      && card.id !== link.card.id
      && card.startYear === link.successorStart.year
      && card.startWeek === link.successorStart.week);
    if (successor && link.card.closed) link.card.closed.successorId = successor.id;
  }
}

function addAusfall(state, rows, year) {
  const raw = legendValue(rows, "Urlaub");
  if (!raw) return;
  for (const piece of String(raw).split(/[^\d]+/)) {
    const week = Number(piece);
    if (week < 1 || week > weeksInYear(year)) continue;
    if (state.ausfall.some((item) => !item.slotId && item.year === year && item.week === week)) continue;
    state.ausfall.push({ year, week, slotId: null });
  }
}

function laufzeitenYear(rows, yearNames) {
  const newest = yearNames.length ? 2000 + Number(yearNames.at(-1)) : 2026;
  const weeks = Number(legendValue(rows, "KW/Jahr"));
  if (weeks) {
    for (let year = newest + 5; year >= newest - 1; year -= 1) {
      if (weeksInYear(year) === weeks) return year;
    }
  }
  return newest;
}

function legendValue(rows, label) {
  for (const row of rows) {
    if (row.row > 15) break;
    for (const [column, value] of Object.entries(row.cells)) {
      if (clean(value) !== label || column.length !== 1) continue;
      const next = String.fromCharCode(column.charCodeAt(0) + 1);
      if (row.cells[next] != null && row.cells[next] !== "") return row.cells[next];
    }
  }
  return "";
}

function parseWeek(value, defaultYear) {
  if (value == null || value === "") return null;
  const text = String(value).trim();
  const slash = text.match(/^(\d{1,2})\s*\/\s*(\d{2,4})$/);
  if (slash) {
    const week = Number(slash[1]);
    let year = Number(slash[2]);
    if (year < 100) year += 2000;
    if (week < 1 || week > 53) return null;
    return { year, week };
  }
  if (!/^\d{1,2}$/.test(text)) return null;
  const week = Number(text);
  if (week < 1 || week > 53) return null;
  if (defaultYear == null) return { week, plain: true };
  return { year: defaultYear, week, plain: true };
}

function resolveFollow(start, follow) {
  if (!follow.plain) return { year: follow.year, week: follow.week };
  if (follow.week > start.week) return { year: start.year, week: follow.week };
  return { year: start.year + 1, week: follow.week };
}

function pausesFrom(note, start) {
  if (!note) return [];
  const pauses = [];
  for (const match of note.matchAll(RANGE)) {
    const startWeek = Number(match[1]);
    const endWeek = Number(match[3]);
    if (startWeek < 1 || startWeek > 53 || endWeek < 1 || endWeek > 53) continue;
    const startYear = yearOf(match[2], start.year);
    let endYear = match[4] ? yearOf(match[4], startYear) : startYear;
    if (!match[4] && endWeek < startWeek) endYear = startYear + 1;
    const weeks = inclusiveWeeks({ year: startYear, week: startWeek }, { year: endYear, week: endWeek });
    if (!weeks) continue;
    const before = note.slice(0, match.index).replace(/gekündigt/ig, "").replace(/KW/ig, "").replace(/[|/?:]+/g, " ").replace(/\s+/g, " ").trim();
    pauses.push({
      id: newId(),
      startYear,
      startWeek,
      weeks,
      reason: before || "Pause",
    });
  }
  return pauses;
}

function yearOf(value, fallback) {
  if (!value) return fallback;
  const year = Number(value);
  return year < 100 ? 2000 + year : year;
}

function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}
