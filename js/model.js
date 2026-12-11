import {
  addDays,
  addWeeks,
  compare,
  formatWeek,
  fromYMD,
  key,
  same,
  weekDate,
  weekDistance,
  weeksInYear,
  ymd,
} from "./isoWeek.js";

export const RHYTHM = [
  { id: "mi", label: "Mi", form: "mittwochs" },
  { id: "do", label: "Do", form: "donnerstags" },
  { id: "beide", label: "beide Tage", form: "wechselnd" },
  { id: "garnicht", label: "gar nicht", form: "gar nicht" },
];

export const PAYMENTS = [
  { id: "lastschrift", label: "Lastschrift" },
  { id: "bar", label: "Bar" },
  { id: "monat", label: "Monatsvertrag" },
];

export const TABLE_UNTIL = { year: 2026, week: 49 };

function paymentOf(value) {
  return PAYMENTS.some((item) => item.id === value) ? value : "lastschrift";
}

export function tablePlan(card, items) {
  const table = Number.isInteger(card.recordedVisits);
  const recorded = table ? card.recordedVisits : 0;
  const covered = table ? items.filter((item) => compare({ year: item.year, week: item.week }, TABLE_UNTIL) <= 0).length : 0;
  const base = Math.max(recorded, covered);
  const offset = base - covered;
  let tenth = null;
  if (covered >= 10) tenth = items[9];
  else if (base < 10) tenth = items[9 - offset] || null;
  return { count: items.length + offset, recorded, covered, tableFull: base >= 10 && covered < 10, tenth };
}

export function emptyState() {
  return {
    version: 1,
    settings: {
      ready: false,
      price: 179,
      slots: [
        { id: "slot-mi", name: "Mittwoch", weekday: 3 },
        { id: "slot-do", name: "Donnerstag", weekday: 4 },
      ],
    },
    participants: [],
    cards: [],
    attendances: [],
    ausfall: [],
    closedSessions: [],
    trials: [],
    sessionCounts: [],
  };
}

export function addTrial(state, week, slotId, date) {
  const next = clone(state);
  next.trials = [...(next.trials || [])];
  next.trials.push({
    id: newId(),
    year: week.year,
    week: week.week,
    slotId,
    date: date || null,
  });
  return next;
}

export function removeTrial(state, trialId) {
  const next = clone(state);
  next.trials = (next.trials || []).filter((item) => item.id !== trialId);
  return next;
}

export function setTrialCount(state, week, slotId, count, date) {
  const next = clone(state);
  const others = (next.trials || []).filter((item) => !(item.year === week.year && item.week === week.week && item.slotId === slotId));
  const n = Math.max(0, Math.min(50, Number(count) || 0));
  next.trials = [
    ...others,
    ...Array.from({ length: n }, () => ({
      id: newId(),
      year: week.year,
      week: week.week,
      slotId,
      date: date || null,
    })),
  ];
  return next;
}

export function sessionClosed(state, year, week, slotId) {
  return (state.closedSessions || []).some((item) => item.year === year && item.week === week && item.slotId === slotId);
}

export function toggleSessionClosed(state, week, slotId) {
  const next = clone(state);
  const list = next.closedSessions || [];
  next.closedSessions = sessionClosed(next, week.year, week.week, slotId)
    ? list.filter((item) => !(item.year === week.year && item.week === week.week && item.slotId === slotId))
    : [...list, { year: week.year, week: week.week, slotId }];
  return next;
}

export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function clone(value) {
  return structuredClone(value);
}

export function wholeAusfall(state) {
  return state.ausfall.filter((item) => !item.slotId);
}

export function pauseWeeks(pause) {
  const weeks = [];
  let cursor = { year: pause.startYear, week: pause.startWeek };
  for (let i = 0; i < pause.weeks; i += 1) {
    weeks.push(cursor);
    cursor = addWeeks(cursor, 1);
  }
  return weeks;
}

export function excludedKeys(card, state) {
  const keys = new Set(wholeAusfall(state).map((item) => key(item)));
  for (const pause of card.pauses || []) {
    for (const week of pauseWeeks(pause)) keys.add(key(week));
  }
  return keys;
}

export function countedWeeks(start, asOf, excluded) {
  if (compare(asOf, start) < 0) return 0;
  let cursor = start;
  let count = 0;
  let guard = 0;
  while (compare(cursor, asOf) <= 0 && guard < 800) {
    if (!excluded.has(key(cursor))) count += 1;
    cursor = addWeeks(cursor, 1);
    guard += 1;
  }
  return count;
}

export function projectEnd(start, excluded) {
  let cursor = start;
  let count = 0;
  let guard = 0;
  while (guard < 800) {
    if (!excluded.has(key(cursor))) {
      count += 1;
      if (count === 26) return cursor;
    }
    cursor = addWeeks(cursor, 1);
    guard += 1;
  }
  return cursor;
}

export function extensionWeeks(start, end, excluded) {
  let cursor = start;
  let count = 0;
  let guard = 0;
  while (compare(cursor, end) <= 0 && guard < 800) {
    if (excluded.has(key(cursor))) count += 1;
    cursor = addWeeks(cursor, 1);
    guard += 1;
  }
  return count;
}

function cardStart(card) {
  return { year: card.startYear, week: card.startWeek };
}

function pauseAt(card, week) {
  return (card.pauses || []).find((pause) => pauseWeeks(pause).some((item) => same(item, week))) || null;
}

function sortedAttendances(state, cardId) {
  return state.attendances
    .filter((item) => item.cardId === cardId)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.slotId.localeCompare(b.slotId));
}

export function evaluateCard(state, card, asOf) {
  const start = cardStart(card);
  const excluded = excludedKeys(card, state);
  const end = projectEnd(start, excluded);
  const weeks = countedWeeks(start, asOf, excluded);
  const extension = extensionWeeks(start, end, excluded);
  const pause = pauseAt(card, asOf);
  const all = sortedAttendances(state, card.id);
  const kept = all.filter((item) => !item.pendingNext);
  const pending = all.filter((item) => item.pendingNext);
  const plan = tablePlan(card, kept);
  const attendanceCount = plan.count;
  const tenth = plan.tenth;
  let tenthInside = false;
  if (tenth) {
    const atTenth = countedWeeks(start, { year: tenth.year, week: tenth.week }, excluded);
    tenthInside = atTenth <= 26;
  } else if (plan.tableFull) {
    tenthInside = weeks <= 26;
  }
  const marker = !card.cancelled && (attendanceCount >= 8 || weeks >= 18);
  let phase = "active";
  if (card.cancelled) {
    phase = attendanceCount >= 10 || weeks > 26 ? "endedNoCharge" : "activeCancelled";
  } else if (pause) {
    phase = "active";
  } else if (attendanceCount >= 10 && tenthInside) {
    phase = "chargeFull";
  } else if (weeks > 26) {
    phase = "chargeExpired";
  }

  const participant = state.participants.find((item) => item.id === card.participantId);
  let hint = null;
  if (!pause && !card.cancelled && participant?.payment !== "monat") {
    if (phase === "chargeExpired") hint = "abgelaufen";
    else if (phase === "chargeFull" && participant?.payment === "bar") hint = "geld";
    else if (phase === "chargeFull") hint = "abbuchen";
    else if (participant?.payment === "bar" && attendanceCount >= 9 && marker) hint = "geld";
  }

  return {
    attendanceCount,
    pendingCount: pending.length,
    countedWeeks: weeks,
    paused: Boolean(pause),
    pause,
    renewalMarker: marker && phase !== "endedNoCharge",
    phase,
    hint,
    extension,
    end,
    tenth,
  };
}

function duringPause(card, week) {
  return (card.pauses || []).some((pause) => pauseWeeks(pause).some((item) => same(item, week)));
}

export function normalizeCard(state, card) {
  if (card.closed) return;
  const start = cardStart(card);
  const excluded = excludedKeys(card, state);
  const items = sortedAttendances(state, card.id);
  const plan = tablePlan(card, items);
  if (!card.cancelled && plan.tableFull) {
    for (const item of items) {
      const week = { year: item.year, week: item.week };
      item.pendingNext = !duringPause(card, week) && compare(week, TABLE_UNTIL) > 0;
    }
    return;
  }
  const tenth = plan.tenth;
  const end = projectEnd(start, excluded);
  let closingDate = ymd(weekDate(end.year, end.week, 7));
  if (tenth && !card.cancelled) {
    const atTenth = countedWeeks(start, { year: tenth.year, week: tenth.week }, excluded);
    if (atTenth <= 26) closingDate = tenth.date;
  }
  for (const item of items) {
    const week = { year: item.year, week: item.week };
    item.pendingNext = !card.cancelled && !duringPause(card, week) && item.date > closingDate;
  }
}

export function normalizeAll(state) {
  for (const person of state.participants) {
    if (person.archived) closeForArchive(state, person.id);
  }
  for (const card of state.cards) {
    if (!card.closed) normalizeCard(state, card);
  }
  return state;
}

function rhythmIndex(rhythm) {
  return { mi: 0, do: 1, beide: 2, garnicht: 3 }[rhythm] ?? 3;
}

export function rhythmLabel(rhythm) {
  return RHYTHM.find((item) => item.id === rhythm)?.label || "gar nicht";
}

export function hintText(participant, evaluation) {
  if (!evaluation.hint) return "";
  if (evaluation.hint === "abgelaufen") {
    return participant.payment === "bar"
      ? "Karte abgelaufen. Bitte Geld mitbringen."
      : "Karte abgelaufen. Bitte abbuchen.";
  }
  if (evaluation.hint === "geld") return "Bitte Geld mitbringen";
  return "Bitte abbuchen";
}

export function statusLine(person, card, evaluation) {
  if (evaluation.paused) {
    const reason = evaluation.pause?.reason ? ` · ${evaluation.pause.reason}` : "";
    return `pausiert${reason}`;
  }
  if (evaluation.phase === "endedNoCharge" || card.closed?.reason === "ended") return "Beendet, keine Abbuchung";
  if (evaluation.hint) return hintText(person, evaluation);
  const parts = [];
  if (evaluation.renewalMarker) parts.push("Verlängerung festgelegt");
  if (card.deferredCancellation) parts.push("Kündigung für die nächste Karte");
  if (card.cancelled) parts.push(card.cancelled.goodwill ? "gekündigt, Kulanz" : "gekündigt");
  return parts.join(" · ");
}

export function openCardFor(state, participantId, asOf) {
  const cards = state.cards.filter((card) => card.participantId === participantId && !card.closed);
  return cards.find((card) => evaluateCard(state, card, asOf).phase !== "endedNoCharge") || null;
}

export function currentCard(state, participantId, asOf) {
  const open = openCardFor(state, participantId, asOf);
  if (open) return open;
  return (
    state.cards.find(
      (card) => card.participantId === participantId && !card.closed && evaluateCard(state, card, asOf).phase === "endedNoCharge",
    ) || null
  );
}

export function cardCoversWeek(state, card, week) {
  if (compare(week, cardStart(card)) < 0) return false;
  if (!card.closed) return true;
  if (card.closed.at) return compare(week, card.closed.at) <= 0;
  if (card.closed.successorId || card.closed.successorStart) {
    const successor = successorOf(state, card);
    const until = successor ? cardStart(successor) : card.closed.successorStart;
    if (until) return compare(week, until) < 0;
  }
  if (card.cancelled) return compare(week, { year: card.cancelled.year, week: card.cancelled.week }) <= 0;
  return compare(week, projectEnd(cardStart(card), excludedKeys(card, state))) <= 0;
}

export function cardAt(state, participantId, week) {
  const cards = state.cards
    .filter((card) => card.participantId === participantId && compare(cardStart(card), week) <= 0)
    .slice()
    .sort((a, b) => compare(cardStart(a), cardStart(b)) || a.id.localeCompare(b.id));
  for (let index = cards.length - 1; index >= 0; index -= 1) {
    if (cardCoversWeek(state, cards[index], week)) return cards[index];
  }
  return null;
}

export function compareFirstName(a, b) {
  const byFirst = a.firstName.localeCompare(b.firstName, "de", { sensitivity: "base" });
  if (byFirst) return byFirst;
  return a.lastName.localeCompare(b.lastName, "de", { sensitivity: "base" });
}

export function visibleParticipants(state, asOf) {
  return state.participants
    .filter((person) => !person.archived && !person.deleted)
    .map((person) => {
      const card = currentCard(state, person.id, asOf);
      const evaluation = card ? evaluateCard(state, card, asOf) : null;
      return { person, card, evaluation };
    })
    .sort((a, b) => (a.person.rhythm === "garnicht") - (b.person.rhythm === "garnicht") || compareFirstName(a.person, b.person));
}

/** Teilnehmer mit gültigem Vertrag in der Kalenderwoche, auch stillgelegt oder später gelöscht. */
export function participantsForWeek(state, week) {
  return state.participants
    .map((person) => {
      const card = cardAt(state, person.id, week);
      if (!card) return null;
      return { person, card, evaluation: evaluateCard(state, card, week) };
    })
    .filter(Boolean)
    .sort((a, b) => (a.person.rhythm === "garnicht") - (b.person.rhythm === "garnicht") || compareFirstName(a.person, b.person));
}

export function slotCancelled(state, year, week, slotId) {
  return state.ausfall.some((item) => item.year === year && item.week === week && (item.slotId === slotId || !item.slotId));
}

export function weekCancelled(state, year, week) {
  return state.ausfall.some((item) => item.year === year && item.week === week && !item.slotId);
}

export function toggleAttendance(state, participantId, slotId, week, asOf) {
  const next = clone(state);
  const person = next.participants.find((item) => item.id === participantId);
  if (person?.deleted) return next;
  const card = cardAt(next, participantId, week);
  if (!card || card.closed) return next;
  if (slotCancelled(next, week.year, week.week, slotId)) return next;
  const evaluation = evaluateCard(next, card, asOf);
  if (evaluation.phase === "endedNoCharge") return next;
  const slot = next.settings.slots.find((item) => item.id === slotId);
  const existing = next.attendances.find(
    (item) => item.cardId === card.id && item.slotId === slotId && item.year === week.year && item.week === week.week,
  );
  if (existing) {
    next.attendances = next.attendances.filter((item) => item.id !== existing.id);
  } else if (slot) {
    next.attendances.push({
      id: newId(),
      cardId: card.id,
      slotId,
      year: week.year,
      week: week.week,
      date: ymd(weekDate(week.year, week.week, slot.weekday)),
      pendingNext: false,
    });
  }
  normalizeCard(next, card);
  return next;
}

export function toggleAusfall(state, week, slotId) {
  const next = clone(state);
  const sameSlot = (item) => item.year === week.year && item.week === week.week && (item.slotId || null) === (slotId || null);
  if (next.ausfall.some(sameSlot)) {
    next.ausfall = next.ausfall.filter((item) => !sameSlot(item));
  } else if (!slotId) {
    next.ausfall = next.ausfall.filter((item) => !(item.year === week.year && item.week === week.week));
    next.ausfall.push({ year: week.year, week: week.week, slotId: null });
  } else if (!weekCancelled(next, week.year, week.week)) {
    next.ausfall.push({ year: week.year, week: week.week, slotId });
  }
  normalizeAll(next);
  return next;
}

export function addParticipant(state, input) {
  const next = clone(state);
  const person = {
    id: newId(),
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    payment: paymentOf(input.payment),
    rhythm: input.rhythm || "mi",
    startYear: input.startYear,
    startWeek: input.startWeek,
    archived: false,
  };
  next.participants.push(person);
  next.cards.push({
    id: newId(),
    participantId: person.id,
    startYear: input.startYear,
    startWeek: input.startWeek,
    pauses: [],
    cancelled: null,
    deferredCancellation: null,
    closed: null,
  });
  return next;
}

export function updateParticipant(state, personId, input) {
  const next = clone(state);
  const person = next.participants.find((item) => item.id === personId);
  if (!person) return next;
  person.firstName = input.firstName.trim();
  person.lastName = input.lastName.trim();
  person.payment = paymentOf(input.payment);
  person.rhythm = input.rhythm;
  return next;
}

export function updateCardStart(state, cardId, week) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card || card.closed) return next;
  card.startYear = week.year;
  card.startWeek = week.week;
  const earliest = next.cards
    .filter((item) => item.participantId === card.participantId)
    .slice()
    .sort((a, b) => compare(cardStart(a), cardStart(b)))[0];
  if (earliest?.id === card.id) {
    const person = next.participants.find((item) => item.id === card.participantId);
    person.startYear = week.year;
    person.startWeek = week.week;
  }
  next.attendances = next.attendances.filter((item) => {
    if (item.cardId !== card.id) return true;
    return compare({ year: item.year, week: item.week }, week) >= 0;
  });
  normalizeCard(next, card);
  return next;
}

export function setPause(state, cardId, pause) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card || card.closed) return { state: next, error: "Die Karte ist abgeschlossen." };
  const candidate = {
    id: pause.id || newId(),
    startYear: pause.startYear,
    startWeek: pause.startWeek,
    weeks: pause.weeks,
    reason: pause.reason.trim(),
  };
  if (!candidate.reason || candidate.weeks < 1) return { state: next, error: "Dauer und Grund werden gebraucht." };
  const others = (card.pauses || []).filter((item) => item.id !== candidate.id);
  const overlap = others.some((item) => rangesOverlap(item, candidate));
  if (overlap) return { state: next, error: "Die Stillegung überschneidet sich mit einer anderen." };
  card.pauses = [...others, candidate];
  normalizeCard(next, card);
  return { state: next, error: "" };
}

function rangesOverlap(a, b) {
  const left = pauseWeeks(a).map(key);
  const right = new Set(pauseWeeks(b).map(key));
  return left.some((item) => right.has(item));
}

export function removePause(state, cardId, pauseId) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card || card.closed) return next;
  card.pauses = card.pauses.filter((item) => item.id !== pauseId);
  normalizeCard(next, card);
  return next;
}

export function markerAt(state, card, week, date) {
  const start = cardStart(card);
  const until = compare(week, start) < 0 ? start : week;
  const excluded = excludedKeys(card, state);
  const weeks = countedWeeks(start, until, excluded);
  const visits = sortedAttendances(state, card.id).filter((item) => !item.pendingNext
    && (date ? item.date <= date : compare({ year: item.year, week: item.week }, until) <= 0));
  return tablePlan(card, visits).count >= 8 || weeks >= 18;
}

export function cancellationOutcome(state, cardId, week, date, goodwill = false) {
  const card = state.cards.find((item) => item.id === cardId);
  if (!card) return null;
  if (!markerAt(state, card, week, date)) return "now";
  return goodwill ? "goodwill" : "next";
}

export function cancelCard(state, cardId, week, asOf, options = {}) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card || card.closed) return next;
  if (card.cancelled || card.deferredCancellation) return next;
  const outcome = cancellationOutcome(next, cardId, week, options.date, options.goodwill);
  const entry = { year: week.year, week: week.week };
  if (options.date) entry.date = options.date;
  if (outcome === "goodwill") entry.goodwill = true;
  if (outcome === "next") card.deferredCancellation = entry;
  else card.cancelled = entry;
  normalizeCard(next, card);
  return next;
}

export function undoCancellation(state, cardId) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card || card.closed) return next;
  card.cancelled = null;
  card.deferredCancellation = null;
  normalizeCard(next, card);
  return next;
}

export function confirmPayment(state, cardId, asOf) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card || card.closed) return next;
  normalizeCard(next, card);
  const evaluation = evaluateCard(next, card, asOf);
  if (evaluation.phase !== "chargeFull" && evaluation.phase !== "chargeExpired") return next;
  let nextStart;
  if (evaluation.phase === "chargeFull") {
    nextStart = evaluation.tenth ? weekFromIsoDate(addDays(evaluation.tenth.date, 1)) : asOf;
  } else {
    nextStart = addWeeks(evaluation.end, 1);
  }
  const successor = {
    id: newId(),
    participantId: card.participantId,
    startYear: nextStart.year,
    startWeek: nextStart.week,
    pauses: [],
    cancelled: card.deferredCancellation ? { ...card.deferredCancellation } : null,
    deferredCancellation: null,
    closed: null,
  };
  card.closed = {
    reason: evaluation.phase === "chargeFull" ? "renewed" : "expired",
    successorId: successor.id,
  };
  next.cards.push(successor);
  for (const attendance of next.attendances) {
    if (attendance.cardId === card.id && attendance.pendingNext) {
      attendance.cardId = successor.id;
      attendance.pendingNext = false;
    }
  }
  normalizeCard(next, successor);
  return next;
}

export function renewMonthly(state, asOf) {
  let next = state;
  for (let guard = 0; guard < 100; guard += 1) {
    const due = next.cards.find((card) => {
      if (card.closed) return false;
      const person = next.participants.find((item) => item.id === card.participantId);
      if (person?.payment !== "monat" || person.archived) return false;
      const phase = evaluateCard(next, card, asOf).phase;
      return phase === "chargeFull" || phase === "chargeExpired";
    });
    if (!due) return next;
    next = confirmPayment(next, due.id, asOf);
  }
  return next;
}

function weekFromIsoDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return fromYMD(year, month, day);
}

export function paymentUndoTarget(state, openCardId) {
  const card = state.cards.find((item) => item.id === openCardId);
  if (!card || card.closed || card.imported) return null;
  if ((card.pauses || []).length) return null;
  if (Number.isInteger(card.recordedVisits) && card.recordedVisits > 0) return null;
  if (state.attendances.some((item) => item.cardId === card.id)) return null;
  return state.cards.find((item) => item.closed?.successorId === card.id) || null;
}

export function undoPayment(state, cardId) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card?.closed?.successorId) return next;
  const successor = next.cards.find((item) => item.id === card.closed.successorId);
  if (!successor || paymentUndoTarget(next, successor.id)?.id !== card.id) return next;
  next.cards = next.cards.filter((item) => item.id !== successor.id);
  card.closed = null;
  normalizeCard(next, card);
  return next;
}

export function startFreshCard(state, participantId, week) {
  const next = clone(state);
  if (next.cards.some((card) => card.participantId === participantId && !card.closed && evaluateCard(next, card, week).phase !== "endedNoCharge")) {
    return next;
  }
  next.cards.push({
    id: newId(),
    participantId,
    startYear: week.year,
    startWeek: week.week,
    pauses: [],
    cancelled: null,
    deferredCancellation: null,
    closed: null,
  });
  const person = next.participants.find((item) => item.id === participantId);
  if (person) person.archived = false;
  return next;
}

function closeForArchive(state, participantId) {
  for (const card of state.cards) {
    if (card.participantId !== participantId || card.closed) continue;
    card.closed = { reason: card.cancelled ? "ended" : "expired", successorId: null, byArchive: true };
  }
}

export function archiveParticipant(state, participantId, archived) {
  const next = clone(state);
  const person = next.participants.find((item) => item.id === participantId);
  if (!person) return next;
  person.archived = archived;
  if (archived) {
    closeForArchive(next, participantId);
  } else {
    for (const card of next.cards) {
      if (card.participantId === participantId && card.closed?.byArchive) {
        card.closed = null;
        normalizeCard(next, card);
      }
    }
  }
  return next;
}

export function deleteParticipant(state, participantId, asOf, date) {
  const next = clone(state);
  const person = next.participants.find((item) => item.id === participantId);
  if (!person || person.deleted) return next;
  const initial = (person.lastName || "").trim().charAt(0).toLocaleUpperCase("de-DE") || "?";
  person.lastName = `${initial}.`;
  person.deleted = true;
  person.deletedAt = date;
  person.archived = true;
  person.rhythm = "garnicht";
  for (const card of next.cards) {
    if (card.participantId !== participantId || card.closed) continue;
    card.closed = { reason: "ended", successorId: null, byDelete: true, at: { year: asOf.year, week: asOf.week } };
  }
  return next;
}

export function closeEndedCard(state, cardId, asOf) {
  const next = clone(state);
  const card = next.cards.find((item) => item.id === cardId);
  if (!card || card.closed) return next;
  const evaluation = evaluateCard(next, card, asOf);
  if (evaluation.phase !== "endedNoCharge") return next;
  card.closed = { reason: "ended", successorId: null };
  const person = next.participants.find((item) => item.id === card.participantId);
  const stillOpen = next.cards.some((item) => item.participantId === card.participantId && !item.closed);
  if (person && !stillOpen) person.archived = true;
  return next;
}

export function noteForCard(card) {
  if (card.note) return card.note;
  const parts = [];
  if (card.cancelled) parts.push(card.cancelled.goodwill ? "gekündigt, Kulanz" : "gekündigt");
  if (card.deferredCancellation && !card.closed) parts.push("Kündigung für die nächste Karte");
  for (const pause of card.pauses || []) {
    const end = addWeeks({ year: pause.startYear, week: pause.startWeek }, pause.weeks - 1);
    parts.push(`${pause.reason} ${formatWeek({ year: pause.startYear, week: pause.startWeek })}-${formatWeek(end)}`);
  }
  return parts.join(" / ");
}

export function successorOf(state, card) {
  if (!card.closed?.successorId) return null;
  return state.cards.find((item) => item.id === card.closed.successorId) || null;
}

export function anzahlKw(card, successor) {
  const target = successor ? cardStart(successor) : card.closed?.successorStart;
  if (!target) return null;
  return weekDistance(cardStart(card), target);
}

export function simpleAnzahlFormula(card, successor, weeksInStartYear) {
  if (!successor) return false;
  if (successor.startYear === card.startYear && successor.startWeek > card.startWeek) return true;
  if (successor.startYear === card.startYear + 1 && successor.startWeek <= card.startWeek && weeksInStartYear === weeksInYear(card.startYear)) {
    return true;
  }
  return false;
}

export { rhythmIndex };
