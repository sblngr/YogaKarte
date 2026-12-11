import { addWeeks, compare, formatLong, fromYMD, inclusiveWeeks, same, todayWeek, weekDate, weeksInYear, ymd } from "./js/isoWeek.js";
import { workbookBytes } from "./js/excel.js";
import {
  addParticipant,
  archiveParticipant,
  cancelCard,
  cancellationOutcome,
  closeEndedCard,
  compareFirstName,
  confirmPayment,
  currentCard,
  deleteParticipant,
  emptyState,
  evaluateCard,
  hintText,
  normalizeAll,
  removePause,
  RHYTHM,
  rhythmLabel,
  setPause,
  startFreshCard,
  statusLine,
  successorOf,
  anzahlKw,
  PAYMENTS,
  TABLE_UNTIL,
  tablePlan,
  renewMonthly,
  toggleAttendance,
  toggleAusfall,
  paymentUndoTarget,
  undoCancellation,
  undoPayment,
  updateCardStart,
  updateParticipant,
  visibleParticipants,
  participantsForWeek,
  weekCancelled,
  slotCancelled,
  sessionClosed,
  toggleSessionClosed,
  setTrialCount,
} from "./js/model.js";
import { applyRetention, cardHistoryDetail, namesKeptForWeek, sessionParticipantCount, sessionTrialCount, weekEditable } from "./js/retention.js";
import { attendanceRows, averageAttendance, averageRedemption, cancellations, droppedWeeks, newcomers, overallAttendanceRows, overallStats, soldCards, trialStats, yearsInState } from "./js/stats.js";
import { importSheets } from "./js/importExcel.js";
import { checkCode, forgetKey, isProtected, loadRecord, protect, saveState, unlock, unprotect, wipe } from "./js/store.js";
import { isSealed, isValidCode } from "./js/vault.js";
import { readWorkbook } from "./js/xlsxRead.js";

const app = document.querySelector("#app");
const tabs = document.querySelector("#tabs");
let db = emptyState();
let screen = "week";
let week = todayWeek();
let slotIndex = 0;
let selectedId = null;
let returnScreen = "week";
let expandedCardId = null;
let statYear = todayWeek().year;
let dialog = null;
let pickerMonth = null;
let notice = "";
let locked = false;
let unlockError = "";
let busy = false;
let hiddenAt = null;
let openedOn = new Date().toDateString();

const LOCK_AFTER_MS = 5 * 60 * 1000;
const FAILS_KEY = "yogakarte-fails";

const weekdays = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

function asOf() {
  return todayWeek();
}

function commit(next) {
  db = renewMonthly(applyRetention(normalizeAll(next), asOf().year), asOf());
  saveState(db);
  render();
}

function prepare(stored) {
  const ready = applyRetention(normalizeAll({
    ...stored,
    trials: stored.trials || [],
    sessionCounts: stored.sessionCounts || [],
    closedSessions: stored.closedSessions || [],
  }), asOf().year);
  const renewed = renewMonthly(ready, asOf());
  saveState(renewed);
  return renewed;
}

function personName(person) {
  return `${person.firstName} ${person.lastName}`;
}

function todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function entryExitLine(person) {
  const start = `ab KW ${person.startWeek}/${person.startYear}`;
  if (!person.deleted) return start;
  return `${start} · gelöscht am ${deDate(person.deletedAt)}`;
}

function deDate(iso) {
  const [year, month, day] = iso.split("-");
  return `${Number(day)}.${Number(month)}.${year}`;
}

function slotName(slotId) {
  return db.settings.slots.find((slot) => slot.id === slotId)?.name || "Stunde";
}

function runtimeLabel(counted) {
  if (counted < 1) return "noch keine der 26 Wochen";
  return `Woche ${Math.min(counted, 26)} von 26`;
}

function visitItems(visits, card) {
  const dated = visits.map((item) => `<li>${deDate(item.date)} · KW ${item.week}/${item.year} · ${escapeHtml(slotName(item.slotId))}</li>`).join("");
  const plan = card ? tablePlan(card, visits) : null;
  const backfilled = plan?.covered ? `, davon ${Math.min(plan.covered, plan.recorded)} mit Datum nachgetragen` : "";
  const recorded = Number.isInteger(card?.recordedVisits)
    ? `<li>${card.recordedVisits} besuchte Stunden aus der Tabelle bis KW ${TABLE_UNTIL.week}/${TABLE_UNTIL.year}${backfilled}</li>`
    : "";
  return recorded + dated || "<li>Noch keine Termine</li>";
}

function hintCount() {
  return visibleParticipants(db, asOf()).filter((row) => row.evaluation?.hint && !row.evaluation.paused).length;
}

function render() {
  if (locked) {
    tabs.hidden = true;
    app.innerHTML = lockView();
    if (dialog) app.insertAdjacentHTML("beforeend", dialogHtml());
    return;
  }
  tabs.hidden = !db.settings.ready;
  tabs.querySelector('[data-screen="hints"] .badge')?.remove();
  const count = hintCount();
  if (count) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = String(count);
    tabs.querySelector('[data-screen="hints"]').append(badge);
  }
  for (const button of tabs.querySelectorAll("button")) {
    button.setAttribute("aria-selected", String(button.dataset.screen === screen));
  }
  if (!db.settings.ready) {
    app.innerHTML = setupView();
    return;
  }
  if (screen === "week") app.innerHTML = weekView();
  else if (screen === "hints") app.innerHTML = hintsView();
  else if (screen === "stats") app.innerHTML = statsView();
  else if (screen === "detail") app.innerHTML = detailView();
  else if (screen === "archive") app.innerHTML = archiveView();
  else app.innerHTML = settingsView();
  if (dialog) app.insertAdjacentHTML("beforeend", dialogHtml());
}

function setupView() {
  return `<form class="panel" data-form="setup">
    <h1>Yoga-Karten</h1>
    <p class="muted">Lege die beiden Stunden fest. Voreingestellt sind Mittwoch und Donnerstag.</p>
    ${db.settings.slots.map((slot, index) => `<div class="grid-2">
      <div><label>Name der ${index + 1}. Stunde</label><input name="name${index}" value="${escapeHtml(slot.name)}" required></div>
      <div><label>Wochentag</label><select name="day${index}">${weekdayOptions(slot.weekday)}</select></div>
    </div>`).join("")}
    <div class="form-actions"><button class="primary" type="submit">Weiter</button></div>
  </form>`;
}

function paymentOptions(selected) {
  return PAYMENTS.map((item) => `<option value="${item.id}" ${item.id === selected ? "selected" : ""}>${item.label}</option>`).join("");
}

function rhythmOptions(selected) {
  return RHYTHM.map((item) => `<option value="${item.id}" ${item.id === selected ? "selected" : ""}>${item.form}</option>`).join("");
}

function visitCountLabel(count) {
  return count === 1 ? "1 Stunde" : `${count} Stunden`;
}

function todayKey() {
  return new Date().toDateString();
}

function defaultSlotIndex() {
  const today = new Date().getDay() || 7;
  let best = 0;
  let bestDay = 0;
  db.settings.slots.forEach((slot, index) => {
    if (slot.weekday <= today && slot.weekday > bestDay) {
      best = index;
      bestDay = slot.weekday;
    }
  });
  return best;
}

function slotDayLabel(slot) {
  const date = weekDate(week.year, week.week, slot.weekday);
  return `${weekdays[slot.weekday - 1].slice(0, 2)} | ${date.getUTCDate()}.${date.getUTCMonth() + 1}.`;
}

function weekdayOptions(selected) {
  return weekdays.map((name, index) => `<option value="${index + 1}" ${index + 1 === selected ? "selected" : ""}>${name}</option>`).join("");
}

function weekView() {
  const slot = db.settings.slots[slotIndex];
  const keepNames = namesKeptForWeek(week, asOf().year);
  const editable = weekEditable(week);
  const whole = weekCancelled(db, week.year, week.week);
  const slotOff = slot && slotCancelled(db, week.year, week.week, slot.id);
  const trials = slot ? sessionTrialCount(db, week.year, week.week, slot.id) : 0;
  if (!keepNames) {
    const people = slot ? sessionParticipantCount(db, week.year, week.week, slot.id) : 0;
    return `${weekHead()}
      <p class="muted intro">Für ${week.year} sind nur noch Teilnehmerzahlen gespeichert.</p>
      <div class="panel"><strong>${people} Teilnehmer</strong><p class="muted">${trials ? `${trials} Probetraining${trials === 1 ? "" : "s"}` : "Keine Probetrainings"}</p></div>`;
  }
  const rows = participantsForWeek(db, week);
  const presentRows = slot ? rows.filter((row) => row.card && db.attendances.some(
    (item) => item.cardId === row.card.id && item.slotId === slot.id && item.year === week.year && item.week === week.week,
  )) : [];
  const presentCount = presentRows.length;
  const done = slot && !whole && !slotOff && sessionClosed(db, week.year, week.week, slot.id);
  const locked = !editable || done || whole || slotOff;
  const list = done
    ? presentRows.map((row) => personRow(row, slot, true)).join("") || `<div class="panel"><p class="muted">Niemand war da.</p></div>`
    : rows.map((row) => personRow(row, slot, locked)).join("") || `<div class="panel"><p>Noch keine Teilnehmer. Lege die erste Karte an.</p></div>`;
  const trialBlock = trialEditor(slot, trials, editable && !whole && !slotOff);
  if (done) {
    return `${weekHead()}
    <div class="section-head"><p class="section-label">Abgeschlossen · ${presentCount} anwesend${trials ? ` · ${trials} Probe` : ""}</p>
      ${editable ? `<button class="icon-button edit-button" data-action="session-edit" aria-label="Bearbeiten">✎</button>` : ""}</div>
    <div class="list">${list}</div>
    ${trialBlock}`;
  }
  return `${weekHead()}
    ${editable ? `<div class="ausfall-row">
      <button class="outline" data-action="ausfall-week" aria-pressed="${whole}" aria-label="${whole ? "Woche findet statt" : "Ganze Woche fällt aus"}">${whole ? "Woche findet statt" : "Woche entfällt"}</button>
      ${whole ? "" : `<button class="outline" data-action="ausfall-slot" aria-pressed="${slotOff}" aria-label="${slotOff ? "Termin findet statt" : "Dieser Termin fällt aus"}">${slotOff ? "Termin findet statt" : "Termin entfällt"}</button>`}
    </div>` : `<p class="muted intro">Änderungen sind nur für die letzten zwei Monate möglich.</p>`}
    ${whole ? `<p class="ausfall-note">Diese Woche fällt aus und zählt nicht zur Laufzeit.</p>` : ""}
    ${slotOff && !whole ? `<p class="ausfall-note">Dieser Termin fällt aus.</p>` : ""}
    <p class="section-label">${rows.length} Teilnehmer · ${presentCount} anwesend</p>
    <div class="list">${list}</div>
    ${trialBlock}
    ${slot && editable && !whole && !slotOff && rows.length ? `<button class="primary close-session" data-action="session-close">Stunde abschließen</button>` : ""}`;
}

function trialEditor(slot, count, canEdit) {
  if (!slot) return "";
  if (!canEdit) {
    return `<div class="panel trial-panel"><h2>Probetrainings</h2><p class="muted">${count ? `${count} an diesem Termin` : "Keine"}</p></div>`;
  }
  return `<div class="panel trial-panel">
    <h2>Probetrainings</h2>
    <p class="muted">Zusätzlich zur Teilnehmerliste, ohne Zehnerkarte.</p>
    <div class="trial-stepper">
      <button class="secondary" type="button" data-action="trial-dec" ${count ? "" : "disabled"} aria-label="Weniger">−</button>
      <strong>${count}</strong>
      <button class="secondary" type="button" data-action="trial-inc" aria-label="Mehr">+</button>
    </div>
  </div>`;
}

function weekHead() {
  return `${top("Woche", true)}
    <div class="week-bar">
      <button class="nav-arrow" data-action="week" data-delta="-1" aria-label="Vorige Woche">‹</button>
      <button class="week-label" data-action="open-picker">${formatLong(week)}</button>
      <button class="nav-arrow" data-action="week" data-delta="1" aria-label="Nächste Woche">›</button>
    </div>
    ${same(week, asOf()) ? "" : `<button class="jump-today" data-action="today-week">Aktuelle KW</button>`}
    ${pickerMonth ? weekPicker() : ""}
    <div class="segment">${db.settings.slots.map((item, index) => `<button data-action="slot" data-index="${index}" aria-pressed="${index === slotIndex}">${escapeHtml(slotDayLabel(item))}</button>`).join("")}</div>`;
}

const monthNames = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

function weekPicker() {
  const { year, month } = pickerMonth;
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (first.getUTCDay() || 7) - 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];
  for (let index = 0; index < offset; index += 1) cells.push(new Date(Date.UTC(year, month - 1, 1 - (offset - index))));
  for (let day = 1; day <= daysInMonth; day += 1) cells.push(new Date(Date.UTC(year, month - 1, day)));
  while (cells.length % 7) {
    const last = cells.at(-1);
    cells.push(new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate() + 1)));
  }
  const rows = [];
  for (let index = 0; index < cells.length; index += 7) {
    const days = cells.slice(index, index + 7);
    const kw = fromYMD(days[0].getUTCFullYear(), days[0].getUTCMonth() + 1, days[0].getUTCDate());
    rows.push({ kw, days });
  }
  const yogaDays = new Set(db.settings.slots.map((slot) => slot.weekday));
  const body = rows.map(({ kw, days }) => {
    const current = same(kw, week);
    const cellsHtml = days.map((date) => {
      const iso = ymd(date);
      const outside = date.getUTCMonth() + 1 !== month;
      const chosen = fromYMD(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
      const weekday = date.getUTCDay() || 7;
      const offered = yogaDays.has(weekday);
      const slot = db.settings.slots.find((item) => item.weekday === weekday);
      const cancelled = offered && slot && slotCancelled(db, chosen.year, chosen.week, slot.id);
      const selected = same(chosen, week) && offered && !cancelled;
      return `<td class="${offered ? "yoga" : ""} ${cancelled ? "off" : ""}"><button data-action="pick-day" data-date="${iso}" class="${outside ? "outside" : ""} ${selected ? "in-week" : ""}">${date.getUTCDate()}</button></td>`;
    }).join("");
    return `<tr class="${current ? "current" : ""}"><th class="kw">${kw.week}</th>${cellsHtml}</tr>`;
  }).join("");
  return `<section class="picker">
    <div class="picker-head">
      <button class="nav-arrow" data-action="picker-month" data-delta="-1" aria-label="Voriger Monat">‹</button>
      <strong>${monthNames[month - 1]} ${year}</strong>
      <button class="nav-arrow" data-action="picker-month" data-delta="1" aria-label="Nächster Monat">›</button>
    </div>
    <table class="picker-grid">
      <thead><tr><th class="kw">KW</th>${["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((label, index) => `<th class="${yogaDays.has(index + 1) ? "yoga" : ""}">${label}</th>`).join("")}</tr></thead>
      <tbody>${body}</tbody>
    </table>
  </section>`;
}

function personRow(row, slot, locked) {
  const present = row.card && db.attendances.some(
    (item) => item.cardId === row.card.id && item.slotId === slot.id && item.year === week.year && item.week === week.week,
  );
  if (row.person.deleted) {
    return `<article class="person">
      <button class="check ${present ? "on" : ""}" disabled aria-pressed="${Boolean(present)}">${present ? "✓" : ""}</button>
      <span class="person-main">
        <strong>${escapeHtml(personName(row.person))}</strong>
        <small>${escapeHtml(entryExitLine(row.person))}</small>
      </span>
    </article>`;
  }
  if (!row.card) {
    return `<article class="person">
      <button class="check" disabled aria-label="Keine laufende Karte"></button>
      <button class="person-main" data-action="open" data-id="${row.person.id}">
        <strong>${escapeHtml(personName(row.person))}</strong>
        <small>Start KW ${row.person.startWeek}/${row.person.startYear} · ${rhythmLabel(row.person.rhythm)}</small>
        <small>Keine laufende Karte</small>
      </button>
      <button class="info-button" data-action="open" data-id="${row.person.id}">Info</button>
    </article>`;
  }
  const hot = row.evaluation.hint && !row.evaluation.paused && !row.card.closed;
  const line = statusLine(row.person, row.card, row.evaluation);
  const disabled = locked || row.card.closed || row.evaluation.phase === "endedNoCharge";
  return `<article class="person ${hot ? "hot" : ""} ${row.evaluation.paused ? "paused" : ""}">
    <button class="check ${present ? "on" : ""}" data-action="attend" data-id="${row.person.id}" ${disabled ? "disabled" : ""} aria-pressed="${present}">${present ? "✓" : ""}</button>
    <button class="person-main" data-action="${disabled ? "open" : "attend"}" data-id="${row.person.id}" ${disabled && !row.card.closed ? "disabled" : ""}>
      <strong>${escapeHtml(personName(row.person))}</strong>
      <small>${row.evaluation.attendanceCount} von 10 · ${runtimeLabel(row.evaluation.countedWeeks)}</small>
      <small>Start KW ${row.person.startWeek}/${row.person.startYear} · ${rhythmLabel(row.person.rhythm)}</small>
      ${line ? `<span class="status-tag">${escapeHtml(line)}</span>` : ""}
    </button>
    <button class="info-button" data-action="open" data-id="${row.person.id}">Info</button>
  </article>`;
}

function hintsView() {
  const groups = [
    ["geld", "Bitte Geld mitbringen"],
    ["abbuchen", "Bitte abbuchen"],
    ["abgelaufen", "Karte abgelaufen"],
  ];
  const rows = visibleParticipants(db, asOf()).filter((row) => row.evaluation?.hint);
  const blocks = groups.map(([id, title]) => {
    const items = rows.filter((row) => row.evaluation.hint === id);
    if (!items.length) return "";
    return `<p class="section-label">${title} · ${items.length}</p><div class="list">${items.map((row) => `<button class="person hint-row" data-action="open" data-id="${row.person.id}"><span class="person-main"><strong>${escapeHtml(personName(row.person))}</strong>${hintText(row.person, row.evaluation) === title ? "" : `<small>${escapeHtml(hintText(row.person, row.evaluation))}</small>`}<small>Start KW ${row.person.startWeek}/${row.person.startYear}</small></span><span class="chevron" aria-hidden="true">›</span></button>`).join("")}</div>`;
  }).join("");
  return `${top("Hinweise")}${blocks || `<div class="panel"><p>Keine offenen Hinweise.</p></div>`}`;
}

function slotShort(slotId) {
  const slot = db.settings.slots.find((item) => item.id === slotId);
  return slot ? weekdays[slot.weekday - 1].slice(0, 2) : "–";
}

function statsView() {
  const years = yearsInState(db);
  if (!years.includes(statYear)) statYear = years[0] || asOf().year;
  const average = averageRedemption(db, statYear);
  const fresh = newcomers(db, statYear);
  const stops = cancellations(db, statYear);
  const drops = droppedWeeks(db, statYear);
  const perDay = averageAttendance(db, statYear);
  const dayRows = attendanceRows(db, statYear);
  const trials = trialStats(db, statYear);
  const overall = overallStats(db, asOf());
  const overallDays = overallAttendanceRows(db);
  return `${top("Statistik")}
    <section class="panel">
      <h2>Gesamt</h2>
      <div class="stat-grid tight">
        <div class="stat-card"><span class="stat-number">${overall.people}</span><span class="muted">Teilnehmer insgesamt</span></div>
        <div class="stat-card"><span class="stat-number">${overall.stayWeeks == null ? "–" : overall.stayWeeks.toLocaleString("de-DE")}</span><span class="muted">Wochen Verweildauer im Durchschnitt</span></div>
        <div class="stat-card wide"><span class="stat-number">${overall.cardsPerPerson == null ? "–" : overall.cardsPerPerson.toLocaleString("de-DE")}</span><span class="muted">Zehnerkarten pro Person im Durchschnitt</span></div>
      </div>
      <details class="fold nested"><summary>Trainingstage insgesamt</summary>
        <ul class="terms">${overallDays.map((row) => `<li>KW ${row.week}/${row.year} · ${escapeHtml(slotShort(row.slotId))} · ${row.count} Teilnehmer</li>`).join("") || "<li class=\"muted\">Noch keine</li>"}</ul>
      </details>
    </section>
    <div class="year-row"><label for="stat-year">Kalenderjahr</label>
    <select id="stat-year" data-action="stat-year">${years.map((year) => `<option value="${year}" ${year === statYear ? "selected" : ""}>${year}</option>`).join("") || `<option value="${statYear}">${statYear}</option>`}</select></div>
    <div class="stat-grid">
      <div class="stat-card"><span class="stat-number">${soldCards(db, statYear).length}</span><span class="muted">${soldCards(db, statYear).length === 1 ? "verkaufte Karte" : "verkaufte Karten"}, laufende mitgezählt</span></div>
      <div class="stat-card"><span class="stat-number">${average ? average.average.toLocaleString("de-DE") : "–"}</span><span class="muted">Wochen durchschnittliche Einlösung${average ? `, ${average.count} ${average.count === 1 ? "Karte" : "Karten"}` : ""}</span></div>
      <div class="stat-card wide"><span class="stat-number">${perDay ? perDay.average.toLocaleString("de-DE") : "–"}</span><span class="muted">Teilnehmer pro Trainingstag im Durchschnitt${perDay ? `, ${perDay.sessions} ${perDay.sessions === 1 ? "Trainingstag" : "Trainingstage"}${perDay.bySlot.length > 1 ? ` · ${perDay.bySlot.map((row) => `${escapeHtml(weekdays[row.slot.weekday - 1].slice(0, 2))} ${row.average.toLocaleString("de-DE")}`).join(" · ")}` : ""}` : ""}</span></div>
      <div class="stat-card wide"><span class="stat-number">${trials.total}</span><span class="muted">${trials.total === 1 ? "Probetraining" : "Probetrainings"}</span></div>
    </div>
    <details class="panel fold"><summary>Trainingstage ${statYear}</summary>
      <ul class="terms">${dayRows.map((row) => `<li>KW ${row.week} · ${escapeHtml(slotShort(row.slotId))} · ${row.count} Teilnehmer</li>`).join("") || "<li class=\"muted\">Noch keine</li>"}</ul>
    </details>
    <details class="panel fold"><summary>Probetrainings ${statYear}</summary>
      <ul class="terms">${trials.rows.map((row) => `<li>KW ${row.week} · ${escapeHtml(slotShort(row.slotId))} · ${row.trials}</li>`).join("") || "<li class=\"muted\">Keine</li>"}</ul>
    </details>
    <details class="panel fold"><summary>${fresh.length} ${fresh.length === 1 ? "Neuzugang" : "Neuzugänge"}</summary><ul class="terms">${fresh.map((person) => `<li>${escapeHtml(personName(person))}, Start KW ${person.startWeek}</li>`).join("") || "<li class=\"muted\">Keine</li>"}</ul></details>
    <details class="panel fold"><summary>${stops.length} ${stops.length === 1 ? "Kündigung" : "Kündigungen"}</summary><ul class="terms">${stops.map((row) => `<li>${escapeHtml(personName(row.person))}${row.week ? `, KW ${row.week}` : ""}</li>`).join("") || "<li class=\"muted\">Keine</li>"}</ul></details>
    <section class="panel"><h2>Ausgefallene Wochen</h2><p class="muted">${drops.map((item) => `KW ${item.week}`).join(", ") || "Keine ganze Woche"}</p></section>`;
}

function detailView() {
  const person = db.participants.find((item) => item.id === selectedId);
  if (!person || person.deleted) return `${top("Teilnehmer")}<button class="back" data-action="back">Zurück</button><div class="panel"><p class="muted">Diese Person wurde gelöscht und lässt sich nicht mehr öffnen.</p></div>`;
  const card = currentCard(db, person.id, asOf()) || db.cards.filter((item) => item.participantId === person.id).at(-1);
  const evaluation = card && !card.closed ? evaluateCard(db, card, asOf()) : null;
  const history = db.cards.filter((item) => item.participantId === person.id && item.closed);
  return `<header class="top"><h1>Teilnehmer</h1></header>
    <button class="back" data-action="back">Zurück</button>
    <h2 class="person-title">${escapeHtml(personName(person))}</h2>
    ${evaluation ? progressBlock(person, card, evaluation) : ""}
    <details class="panel fold">
    <summary>Daten</summary>
    <form data-form="person">
      <div class="grid-2">
        <div><label>Vorname</label><input name="firstName" value="${escapeHtml(person.firstName)}" required></div>
        <div><label>Nachname</label><input name="lastName" value="${escapeHtml(person.lastName)}" required></div>
      </div>
      <label>Zahlungsart</label>
      <select name="payment">${paymentOptions(person.payment)}</select>
      <label>Kommt in der Regel</label>
      <select name="rhythm">${rhythmOptions(person.rhythm)}</select>
      ${card && !card.closed ? `<div class="grid-2"><div><label>Start-KW</label><input name="startWeek" type="number" min="1" max="53" value="${card.startWeek}"></div><div><label>Startjahr</label><input name="startYear" type="number" value="${card.startYear}"></div></div>` : `<p class="muted">Start KW ${person.startWeek}/${person.startYear}</p>`}
      <div class="form-actions"><button class="primary" type="submit">Speichern</button></div>
    </form>
    </details>
    ${card ? pauseBlock(card) : ""}
    ${historyBlock(history)}
    <div class="row-actions page-actions">
      ${person.archived ? `<button class="secondary" data-action="archive" data-id="${person.id}" data-value="0">Wieder aufnehmen</button>` : `<button class="secondary" data-action="archive" data-id="${person.id}" data-value="1">Archivieren</button>`}
      ${!currentCard(db, person.id, asOf()) ? `<button class="primary" data-action="fresh">Neue Karte</button>` : ""}
    </div>`;
}

function progressBlock(person, card, evaluation) {
  const line = statusLine(person, card, evaluation);
  const visits = db.attendances.filter((item) => item.cardId === card.id && !item.pendingNext);
  const pending = db.attendances.filter((item) => item.cardId === card.id && item.pendingNext);
  const canUndo = paymentUndoTarget(db, card.id);
  const visitsDone = Math.min(evaluation.attendanceCount, 10);
  const weeksDone = Math.max(0, Math.min(evaluation.countedWeeks, 26));
  return `<section class="panel">
    <h2>Aktuelle Karte</h2>
    <div class="meter"><div class="meter-head"><span>Stunden</span><strong>${evaluation.attendanceCount} von 10</strong></div>
      <div class="dots">${Array.from({ length: 10 }, (_, index) => `<span class="${index < visitsDone ? "on" : ""}"></span>`).join("")}</div></div>
    <div class="meter"><div class="meter-head"><span>Laufzeit</span><strong>${runtimeLabel(evaluation.countedWeeks)}</strong></div>
      <div class="bar"><span style="width:${(weeksDone / 26) * 100}%"></span></div></div>
    ${line ? `<span class="status-tag ${evaluation.hint && !evaluation.paused ? "alert" : ""}">${escapeHtml(line)}</span>` : ""}
    <p class="muted">Ende voraussichtlich ${formatLong(evaluation.end)}</p>
    ${cancelDateLine(card)}
    ${evaluation.countedWeeks < 1 ? `<p class="muted">Gezählt wird ab der ersten Woche, die stattfindet. Das ist dann Woche 1 von 26.</p>` : ""}
    <div class="row-actions">
      ${evaluation.hint ? `<button class="primary" data-action="pay" data-id="${card.id}">${person.payment === "bar" ? "Zahlung erhalten" : "Abgebucht"}</button>` : ""}
      ${canUndo && person.payment !== "monat" ? `<button class="secondary" data-action="undo-pay" data-id="${canUndo.id}">Bestätigung zurücknehmen</button>` : ""}
      ${evaluation.phase === "endedNoCharge" ? `<button class="secondary" data-action="close-ended" data-id="${card.id}">Beenden und archivieren</button>` : ""}
      ${!card.cancelled && !card.deferredCancellation && evaluation.phase !== "endedNoCharge" ? `<button class="danger" data-action="cancel" data-id="${card.id}">Kündigen</button>` : ""}
      ${(card.cancelled || card.deferredCancellation) && !card.closed ? `<button class="secondary" data-action="undo-cancel" data-id="${card.id}">Kündigung zurücknehmen</button>` : ""}
    </div>
  </section>
  <section class="panel">
    <h2>Termine</h2>
    <ul class="terms">${visitItems(visits, card)}</ul>
    ${card.note ? `<p class="muted">${escapeHtml(card.note)}</p>` : ""}
    ${pending.length ? `<p class="muted">${pending.length} Termin${pending.length === 1 ? "" : "e"} für die nächste Karte vorgemerkt</p>` : ""}
  </section>`;
}

function cancelDateLine(card) {
  const entry = card.cancelled || card.deferredCancellation;
  if (!entry) return "";
  const when = entry.date ? `am ${deDate(entry.date)}` : entry.week ? `in KW ${entry.week}/${entry.year}` : "";
  return when ? `<p class="muted">Kündigung eingegangen ${when}</p>` : "";
}

function pauseBlock(card) {
  if (card.closed) return "";
  const start = asOf();
  const weeks = 4;
  const endDate = ymd(weekDate(addWeeks(start, weeks - 1).year, addWeeks(start, weeks - 1).week, 7));
  const rows = (card.pauses || []).map((pause) => {
    const end = addWeeks({ year: pause.startYear, week: pause.startWeek }, pause.weeks - 1);
    return `<li>${escapeHtml(pause.reason)} · KW ${pause.startWeek}/${pause.startYear} bis KW ${end.week}/${end.year}
      <button class="text-button" data-action="delete-pause" data-card="${card.id}" data-pause="${pause.id}">Entfernen</button></li>`;
  }).join("");
  const pauseCount = (card.pauses || []).length;
  const pauseTitle = pauseCount === 1 ? "1 Stillegung" : pauseCount > 1 ? `${pauseCount} Stillegungen` : "Stillegung";
  return `<details class="panel fold" ${pauseCount ? "open" : ""}>
    <summary>${pauseTitle}</summary>
    <form data-form="pause" data-card="${card.id}">
    <div class="grid-2">
      <div><label>Beginn-KW</label><input name="startWeek" type="number" min="1" max="53" value="${start.week}" required></div>
      <div><label>Jahr</label><input name="startYear" type="number" value="${start.year}" required></div>
    </div>
    <label>Ende am</label><input name="endDate" type="date" value="${endDate}" required>
    <label>Dauer in Wochen</label><input name="weeks" type="number" min="1" value="${weeks}" required>
    <p class="muted" data-pause-preview>${escapeHtml(pauseSummary(start, weeks, endDate))}</p>
    <label>Grund</label><input name="reason" list="reasons" placeholder="verletzt oder schwanger" required>
    <datalist id="reasons"><option value="verletzt"><option value="schwanger"></datalist>
    <button class="secondary" type="submit">Stillegung eintragen</button>
    <ul class="terms">${rows}</ul>
    </form>
  </details>`;
}

function pauseSummary(start, weeks, endDateValue) {
  if (!Number.isInteger(weeks) || weeks < 1) return "Das Enddatum liegt vor dem Beginn.";
  const last = addWeeks(start, weeks - 1);
  const sunday = ymd(weekDate(last.year, last.week, 7));
  let note = `${weeks} ${weeks === 1 ? "Woche" : "Wochen"}, ${formatLong(start)} bis ${formatLong(last)}.`;
  if (endDateValue && endDateValue !== sunday) {
    const [year, month, day] = endDateValue.split("-").map(Number);
    const chosen = fromYMD(year, month, day);
    note += ` ${deDate(endDateValue)} liegt in ${formatLong(chosen)}. Gezählt wird die ganze Kalenderwoche, bis ${deDate(sunday)}.`;
  }
  return note;
}

function readPauseStart(form) {
  return { year: Number(form.startYear.value), week: Number(form.startWeek.value) };
}

function syncPauseFields(form, source) {
  const start = readPauseStart(form);
  if (!start.year || !start.week) return;
  if (source === "endDate" && form.endDate.value) {
    const [year, month, day] = form.endDate.value.split("-").map(Number);
    const weeks = inclusiveWeeks(start, fromYMD(year, month, day));
    form.weeks.value = weeks == null ? "" : String(weeks);
  } else {
    const weeks = Number(form.weeks.value);
    if (Number.isInteger(weeks) && weeks >= 1) {
      const last = addWeeks(start, weeks - 1);
      form.endDate.value = ymd(weekDate(last.year, last.week, 7));
    }
  }
  const preview = form.querySelector("[data-pause-preview]");
  if (preview) preview.textContent = pauseSummary(start, Number(form.weeks.value), form.endDate.value);
}

function archiveSpan(cards) {
  if (!cards.length) return "";
  const starts = cards.map((card) => ({ year: card.startYear, week: card.startWeek, date: "" }));
  starts.sort((a, b) => compare(a, b));
  const first = starts[0];
  let last = starts.at(-1);
  const ids = new Set(cards.map((card) => card.id));
  for (const item of db.attendances) {
    if (!ids.has(item.cardId)) continue;
    const point = { year: item.year, week: item.week, date: item.date || "" };
    const order = compare(point, last);
    if (order > 0 || (order === 0 && point.date > last.date)) last = point;
  }
  const end = last.date ? deDate(last.date) : `KW ${last.week}/${last.year}`;
  return `KW ${first.week}/${first.year} – ${end}`;
}

function archiveView() {
  const people = db.participants.filter((person) => person.archived && !person.deleted).sort(compareFirstName);
  const rows = people.map((person) => {
    const cards = db.cards.filter((card) => card.participantId === person.id);
    const closed = cards.filter((card) => card.closed).length;
    const countLabel = closed === 1 ? "1 Karte abgeschlossen" : `${closed} Karten abgeschlossen`;
    const span = archiveSpan(cards);
    return `<article class="person archive-person">
      <button class="person-main" data-action="open" data-id="${person.id}">
        <strong>${escapeHtml(personName(person))}</strong>
        <small>${countLabel}</small>
        ${span ? `<small>${escapeHtml(span)}</small>` : ""}
      </button>
      <div class="archive-actions">
        <button class="text-button" data-action="archive" data-id="${person.id}" data-value="0">Wieder aufnehmen</button>
        <button class="danger" data-action="delete-person" data-id="${person.id}">Löschen</button>
      </div>
    </article>`;
  }).join("");
  return `<header class="top"><h1>Archiv</h1></header>
    <button class="back" data-action="archive-back">Zurück</button>
    <p class="muted intro">Hier liegen archivierte Teilnehmer. Ein Tipp zeigt die Karten und Termine. Löschen anonymisiert die Person: Vorname und Anfangsbuchstabe bleiben für Statistik und alte Listen.</p>
    <div class="list">${rows || `<div class="panel"><p>Niemand ist archiviert.</p></div>`}</div>`;
}

function historyBlock(cards) {
  if (!cards.length) return "";
  const runtimes = cards.map((card) => anzahlKw(card, successorOf(db, card))).filter((weeks) => weeks != null);
  const average = runtimes.length ? Math.round((runtimes.reduce((sum, weeks) => sum + weeks, 0) / runtimes.length) * 10) / 10 : null;
  const averageLine = average == null ? "" : `<p class="muted">Durchschnittliche Laufzeit ${average.toLocaleString("de-DE")} Wochen${runtimes.length < cards.length ? `, aus ${runtimes.length} verlängerten ${runtimes.length === 1 ? "Karte" : "Karten"}` : ""}</p>`;
  return `<section class="panel"><h2>${cards.length} ${cards.length === 1 ? "abgeschlossene Karte" : "abgeschlossene Karten"}</h2>${averageLine}<ul class="history-links">${cards.map((card) => {
    const open = expandedCardId === card.id;
    const visits = db.attendances.filter((item) => item.cardId === card.id && !item.pendingNext);
    const endLabel = { renewed: "verlängert", expired: "abgelaufen", ended: "gekündigt" }[card.closed.reason] || "abgeschlossen";
    const withDates = cardHistoryDetail(card, asOf().year);
    return `<li><button class="card-link" data-action="expand" data-id="${card.id}" aria-expanded="${open}">Start KW ${card.startWeek}/${card.startYear} · ${endLabel} · ${visitCountLabel(evaluateCard(db, card, asOf()).attendanceCount)}</button>
      ${open ? (withDates
        ? `<h3 class="sub-title">Termine</h3><ul class="terms">${visitItems(visits, card)}</ul>${card.note ? `<p class="muted">${escapeHtml(card.note)}</p>` : ""}`
        : `<p class="muted">Einzeltermine werden nur für ${asOf().year - 1} und ${asOf().year} aufbewahrt.</p>${card.note ? `<p class="muted">${escapeHtml(card.note)}</p>` : ""}`) : ""}</li>`;
  }).join("")}</ul></section>`;
}

function settingsView() {
  return `${top("Einstellungen")}
    <div class="panel">
      <h2>Excel per E-Mail</h2>
      <p class="muted">Erzeugt Laufzeiten, die Jahresblätter und Statistik. Im Teilen-Menü Mail wählen.</p>
      <div class="row-actions"><button class="primary" data-action="excel">Excel teilen</button></div>
    </div>
    <form class="panel" data-form="settings">
      <h2>Stunden und Preis</h2>
      <label>Kartenpreis in Euro</label>
      <input name="price" type="number" min="0" step="1" value="${db.settings.price}">
      ${db.settings.slots.map((slot, index) => `<div class="grid-2"><div><label>Stunde ${index + 1}</label><input name="name${index}" value="${escapeHtml(slot.name)}"></div><div><label>Wochentag</label><select name="day${index}">${weekdayOptions(slot.weekday)}</select></div></div>`).join("")}
      <div class="form-actions"><button class="primary" type="submit">Sichern</button></div>
    </form>
    <div class="panel">
      <h2>Sicherung</h2>
      <p class="muted">Die Datei kannst du in der Dateien-App ablegen und später wieder einlesen.</p>
      <div class="row-actions"><button class="secondary" data-action="backup">Sicherung speichern</button></div>
      <label>Sicherung einlesen</label><input type="file" accept="application/json" data-action="restore">
    </div>
    ${codePanel()}
    <div class="panel">
      <h2>Excel einlesen</h2>
      <p class="muted">Übernimmt Laufzeiten und die Jahresblätter ab 2022. Gespeichert wird nur, was in der Tabelle steht: Karte, Stundenanzahl, Notiz und Urlaubswochen. Einzelne Termine legt die App dabei nicht an.</p>
      <label>Excel-Datei wählen</label><input type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream" data-action="import-excel">
      ${notice ? `<p>${escapeHtml(notice)}</p>` : ""}
    </div>`;
}

function codePanel() {
  if (!isProtected()) {
    return `<div class="panel">
      <h2>Code-Schutz</h2>
      <p class="muted">Mit einem 6-stelligen Code werden die Daten verschlüsselt gespeichert. Die App fragt beim Öffnen und nach 5 Minuten im Hintergrund danach.</p>
      <div class="row-actions"><button class="primary" data-action="code-set">Code festlegen</button></div>
    </div>`;
  }
  return `<div class="panel">
    <h2>Code-Schutz</h2>
    <p class="muted">Aktiv. Die Daten sind verschlüsselt. Sicherungsdatei und Excel sind nicht verschlüsselt.</p>
    <div class="row-actions"><button class="secondary" data-action="lock-now">Jetzt sperren</button><button class="secondary" data-action="code-change">Code ändern</button><button class="secondary" data-action="code-off">Code entfernen</button></div>
  </div>`;
}

function codeInput(name, label, extra = "") {
  return `<label>${label}</label><input name="${name}" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required${extra}>`;
}

function lockView() {
  const wait = waitSeconds();
  return `<header class="top"><h1>Yoga-Karten</h1></header>
    <form class="panel lock-panel" data-form="unlock">
      ${codeInput("unlockCode", "Code eingeben", wait || busy ? " disabled" : "")}
      ${wait ? `<p class="error">Zu viele Versuche. Bitte in ${wait} Sekunden erneut versuchen.</p>` : unlockError ? `<p class="error">${escapeHtml(unlockError)}</p>` : ""}
      <button class="primary" type="submit"${wait || busy ? " disabled" : ""}>${busy ? "Bitte warten …" : "Entsperren"}</button>
      <button class="text-button" type="button" data-action="code-forgot">Code vergessen?</button>
    </form>`;
}

function readFails() {
  try {
    return JSON.parse(localStorage.getItem(FAILS_KEY)) || { count: 0, until: 0 };
  } catch {
    return { count: 0, until: 0 };
  }
}

function waitSeconds() {
  return Math.max(0, Math.ceil((readFails().until - Date.now()) / 1000));
}

function registerFail() {
  const fails = readFails();
  fails.count += 1;
  if (fails.count >= 5) fails.until = Date.now() + Math.min(15 * 60, 30 * 2 ** (fails.count - 5)) * 1000;
  localStorage.setItem(FAILS_KEY, JSON.stringify(fails));
  const wait = waitSeconds();
  if (wait) setTimeout(() => locked && render(), wait * 1000 + 100);
}

async function tryUnlock(code) {
  if (busy || waitSeconds()) return;
  busy = true;
  unlockError = "";
  render();
  try {
    const state = await unlock(code);
    localStorage.removeItem(FAILS_KEY);
    db = prepare(state);
    slotIndex = defaultSlotIndex();
    locked = false;
    busy = false;
    render();
  } catch {
    busy = false;
    unlockError = "Der Code stimmt nicht.";
    registerFail();
    render();
  }
}

async function lockApp() {
  locked = true;
  dialog = null;
  unlockError = "";
  render();
  await forgetKey();
  db = emptyState();
}

function dialogError(message) {
  dialog.error = message;
  busy = false;
  render();
}

function askSetCode() {
  dialog = {
    title: "Code festlegen",
    body: "Ohne Code kommt danach niemand an die Daten, auch du nicht. Wenn du ihn vergisst, hilft nur eine Sicherungsdatei. Speichere deshalb vorher eine Sicherung.",
    fields: `${codeInput("code1", "Neuer Code (6 Ziffern)")}${codeInput("code2", "Code wiederholen")}`,
    confirm: "Code festlegen",
    onSubmit: async (data) => {
      const code = String(data.get("code1"));
      if (!isValidCode(code)) return dialogError("Der Code muss aus 6 Ziffern bestehen.");
      if (code !== String(data.get("code2"))) return dialogError("Die beiden Eingaben stimmen nicht überein.");
      if (busy) return;
      busy = true;
      await protect(db, code);
      busy = false;
      dialog = null;
      render();
    },
  };
}

function askChangeCode() {
  dialog = {
    title: "Code ändern",
    body: "Gib zuerst den bisherigen Code ein.",
    fields: `${codeInput("old", "Bisheriger Code")}${codeInput("code1", "Neuer Code (6 Ziffern)")}${codeInput("code2", "Neuen Code wiederholen")}`,
    confirm: "Code ändern",
    onSubmit: async (data) => {
      const code = String(data.get("code1"));
      if (!isValidCode(code)) return dialogError("Der neue Code muss aus 6 Ziffern bestehen.");
      if (code !== String(data.get("code2"))) return dialogError("Die beiden neuen Eingaben stimmen nicht überein.");
      if (busy) return;
      busy = true;
      if (!(await checkCode(String(data.get("old"))))) return dialogError("Der bisherige Code stimmt nicht.");
      await protect(db, code);
      busy = false;
      dialog = null;
      render();
    },
  };
}

function askRemoveCode() {
  dialog = {
    title: "Code entfernen",
    body: "Die Daten werden danach wieder unverschlüsselt gespeichert und die App öffnet sich ohne Code.",
    fields: codeInput("old", "Code"),
    confirm: "Code entfernen",
    danger: true,
    onSubmit: async (data) => {
      if (busy) return;
      busy = true;
      if (!(await checkCode(String(data.get("old"))))) return dialogError("Der Code stimmt nicht.");
      await unprotect(db);
      busy = false;
      dialog = null;
      render();
    },
  };
}

function askForgotCode() {
  dialog = {
    title: "Code vergessen",
    body: "Ohne Code lassen sich die Daten nicht entschlüsseln. Du kannst alles auf diesem iPhone löschen und danach unter Einstellungen eine Sicherungsdatei einlesen.",
    fields: `<label class="check-line"><input type="checkbox" name="sure" required> Ja, alle Daten auf diesem iPhone löschen</label>`,
    confirm: "Alles löschen",
    danger: true,
    onSubmit: async () => {
      await wipe();
      localStorage.removeItem(FAILS_KEY);
      db = emptyState();
      locked = false;
      dialog = null;
      screen = "week";
      render();
    },
  };
}

function top(title, withAdd = false) {
  return `<header class="top"><h1>${title}</h1><div class="row-actions">
    ${withAdd ? `<button class="text-button" data-action="archive-list">Archiv${archiveCount() ? ` ${archiveCount()}` : ""}</button><button class="icon-button" data-action="add" aria-label="Teilnehmer anlegen">+</button>` : ""}
    <button class="icon-button" data-action="settings" aria-label="Einstellungen">⚙</button>
  </div></header>`;
}

function archiveCount() {
  return db.participants.filter((person) => person.archived && !person.deleted).length;
}

function dialogHtml() {
  return `<div class="modal"><form class="sheet" data-form="dialog"${dialog.card ? ` data-card="${dialog.card}"` : ""}>
    <h2>${escapeHtml(dialog.title)}</h2>
    <p class="muted">${escapeHtml(dialog.body)}</p>
    ${dialog.fields || ""}
    ${dialog.error ? `<p class="error">${escapeHtml(dialog.error)}</p>` : ""}
    <div class="form-actions"><button class="secondary" type="button" data-action="dialog-cancel">Abbrechen</button><button class="${dialog.danger ? "danger" : "primary"}" type="submit">${escapeHtml(dialog.confirm || "Weiter")}</button></div>
  </form></div>`;
}

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target || target.matches("input[type=file], select")) return;
  const action = target.dataset.action;
  if (action === "week") week = addWeeks(week, Number(target.dataset.delta));
  if (action === "today-week") {
    week = todayWeek();
    slotIndex = defaultSlotIndex();
    pickerMonth = null;
  }
  if (action === "open-picker") {
    if (pickerMonth) pickerMonth = null;
    else {
      const monday = weekDate(week.year, week.week, 1);
      pickerMonth = { year: monday.getUTCFullYear(), month: monday.getUTCMonth() + 1 };
    }
  }
  if (action === "picker-month" && pickerMonth) {
    const cursor = new Date(Date.UTC(pickerMonth.year, pickerMonth.month - 1 + Number(target.dataset.delta), 1));
    pickerMonth = { year: cursor.getUTCFullYear(), month: cursor.getUTCMonth() + 1 };
  }
  if (action === "pick-day") {
    const [year, month, day] = target.dataset.date.split("-").map(Number);
    week = fromYMD(year, month, day);
    pickerMonth = null;
  }
  if (action === "slot") slotIndex = Number(target.dataset.index);
  if (action === "attend") {
    if (!weekEditable(week) || !namesKeptForWeek(week, asOf().year)) return;
    commit(toggleAttendance(db, target.dataset.id, db.settings.slots[slotIndex].id, week, asOf()));
  }
  if (action === "trial-inc" || action === "trial-dec") {
    if (!weekEditable(week) || !namesKeptForWeek(week, asOf().year)) return;
    const slot = db.settings.slots[slotIndex];
    if (!slot) return;
    const nextCount = sessionTrialCount(db, week.year, week.week, slot.id) + (action === "trial-inc" ? 1 : -1);
    commit(setTrialCount(db, week, slot.id, nextCount, ymd(weekDate(week.year, week.week, slot.weekday))));
  }
  if (action === "open") {
    const person = db.participants.find((item) => item.id === target.dataset.id);
    if (person?.deleted) return;
    returnScreen = screen === "archive" ? "archive" : "week";
    selectedId = target.dataset.id;
    screen = "detail";
  }
  if (action === "back") screen = returnScreen;
  if (action === "archive-back") {
    screen = "week";
    returnScreen = "week";
  }
  if (action === "archive-list") screen = "archive";
  if (action === "settings") screen = "settings";
  if (action === "add") openNewParticipant();
  if (action === "session-close" || action === "session-edit") {
    if (!weekEditable(week) || !namesKeptForWeek(week, asOf().year)) return;
    commit(toggleSessionClosed(db, week, db.settings.slots[slotIndex].id));
    scrollTo(0, 0);
  }
  if (action === "ausfall-week") {
    if (!weekEditable(week)) return;
    commit(toggleAusfall(db, week, null));
  }
  if (action === "ausfall-slot") {
    if (!weekEditable(week)) return;
    commit(toggleAusfall(db, week, db.settings.slots[slotIndex].id));
  }
  if (action === "pay") commit(confirmPayment(db, target.dataset.id, asOf()));
  if (action === "undo-pay") commit(undoPayment(db, target.dataset.id));
  if (action === "close-ended") commit(closeEndedCard(db, target.dataset.id, asOf()));
  if (action === "cancel") askCancel(target.dataset.id);
  if (action === "undo-cancel") commit(undoCancellation(db, target.dataset.id));
  if (action === "archive") commit(archiveParticipant(db, target.dataset.id || selectedId, target.dataset.value === "1"));
  if (action === "delete-person") askDelete(target.dataset.id);
  if (action === "fresh") commit(startFreshCard(db, selectedId, asOf()));
  if (action === "expand") expandedCardId = expandedCardId === target.dataset.id ? null : target.dataset.id;
  if (action === "delete-pause") commit(removePause(db, target.dataset.card, target.dataset.pause));
  if (action === "backup") downloadBackup();
  if (action === "excel") shareExcel();
  if (action === "dialog-cancel") dialog = null;
  if (action === "code-set") askSetCode();
  if (action === "code-change") askChangeCode();
  if (action === "code-off") askRemoveCode();
  if (action === "code-forgot") askForgotCode();
  if (action === "lock-now") {
    lockApp();
    return;
  }
  if (action !== "attend" && action !== "ausfall-week" && action !== "ausfall-slot" && action !== "pay" && action !== "undo-pay" && action !== "close-ended" && action !== "undo-cancel" && action !== "archive" && action !== "fresh" && action !== "delete-pause" && action !== "trial-inc" && action !== "trial-dec" && action !== "session-close" && action !== "session-edit") render();
});

app.addEventListener("input", (event) => {
  if (event.target.name === "unlockCode") {
    event.target.value = event.target.value.replace(/\D/g, "").slice(0, 6);
    if (event.target.value.length === 6) tryUnlock(event.target.value);
    return;
  }
  const cancelForm = event.target.closest('[data-form="dialog"][data-card]');
  if (cancelForm) {
    syncCancelPreview(cancelForm);
    return;
  }
  const form = event.target.closest('[data-form="pause"]');
  if (!form || !event.target.name) return;
  syncPauseFields(form, event.target.name);
});

app.addEventListener("change", (event) => {
  const cancelForm = event.target.closest('[data-form="dialog"][data-card]');
  if (cancelForm) syncCancelPreview(cancelForm);
  if (event.target.dataset.action === "stat-year") {
    statYear = Number(event.target.value);
    render();
  }
  if (event.target.dataset.action === "restore") restoreBackup(event.target.files?.[0]);
  if (event.target.dataset.action === "import-excel") {
    const file = event.target.files?.[0];
    event.target.value = "";
    importExcelFile(file);
  }
});

app.addEventListener("submit", (event) => {
  const form = event.target;
  event.preventDefault();
  const data = new FormData(form);
  if (form.dataset.form === "unlock") {
    tryUnlock(String(data.get("unlockCode")));
    return;
  }
  if (form.dataset.form === "setup" || form.dataset.form === "settings") {
    db.settings.slots = db.settings.slots.map((slot, index) => ({
      ...slot,
      name: String(data.get(`name${index}`) || slot.name),
      weekday: Number(data.get(`day${index}`)),
    }));
    if (form.dataset.form === "settings") db.settings.price = Number(data.get("price")) || 0;
    db.settings.ready = true;
    commit(db);
    if (form.dataset.form === "setup") screen = "week";
  }
  if (form.dataset.form === "person") savePerson(data);
  if (form.dataset.form === "pause") savePause(form.dataset.card, data);
  if (form.dataset.form === "dialog" && dialog?.onSubmit) dialog.onSubmit(data);
});

tabs.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  screen = button.dataset.screen;
  render();
});

function savePerson(data) {
  let next = updateParticipant(db, selectedId, {
    firstName: data.get("firstName"),
    lastName: data.get("lastName"),
    payment: data.get("payment"),
    rhythm: data.get("rhythm"),
  });
  const card = currentCard(next, selectedId, asOf());
  if (card && data.get("startWeek")) {
    next = updateCardStart(next, card.id, { year: Number(data.get("startYear")), week: Number(data.get("startWeek")) });
  }
  commit(next);
}

function savePause(cardId, data) {
  const start = { year: Number(data.get("startYear")), week: Number(data.get("startWeek")) };
  const endDate = String(data.get("endDate") || "");
  let weeks = Number(data.get("weeks"));
  if (endDate) {
    const [year, month, day] = endDate.split("-").map(Number);
    weeks = inclusiveWeeks(start, fromYMD(year, month, day));
  }
  if (weeks == null) {
    dialog = { title: "Stillegung", body: "Das Enddatum liegt vor dem Beginn.", confirm: "Verstanden", onSubmit: () => { dialog = null; render(); } };
    render();
    return;
  }
  const result = setPause(db, cardId, {
    startYear: start.year,
    startWeek: start.week,
    weeks,
    reason: String(data.get("reason") || ""),
  });
  if (result.error) {
    dialog = { title: "Stillegung", body: result.error, confirm: "Verstanden", onSubmit: () => { dialog = null; render(); } };
    render();
    return;
  }
  commit(result.state);
}

function openNewParticipant() {
  const now = asOf();
  dialog = {
    title: "Teilnehmer",
    body: "Die erste Karte beginnt mit der Start-KW.",
    confirm: "Anlegen",
    fields: `<label>Vorname</label><input name="firstName" required>
      <label>Nachname</label><input name="lastName" required>
      <label>Zahlungsart</label><select name="payment">${paymentOptions("lastschrift")}</select>
      <label>Kommt in der Regel</label><select name="rhythm">${rhythmOptions("mi")}</select>
      <div class="grid-2"><div><label>Start-KW</label><input name="startWeek" type="number" min="1" max="${weeksInYear(now.year)}" value="${now.week}"></div><div><label>Jahr</label><input name="startYear" type="number" value="${now.year}"></div></div>`,
    onSubmit: (data) => {
      dialog = null;
      commit(addParticipant(db, {
        firstName: String(data.get("firstName") || ""),
        lastName: String(data.get("lastName") || ""),
        payment: data.get("payment"),
        rhythm: data.get("rhythm"),
        startYear: Number(data.get("startYear")),
        startWeek: Number(data.get("startWeek")),
      }));
    },
  };
  render();
}

function askDelete(personId) {
  const person = db.participants.find((item) => item.id === personId);
  if (!person) return;
  dialog = {
    title: "Löschen",
    body: `${personName(person)} wird anonymisiert: Es bleiben Vorname, Anfangsbuchstabe des Nachnamens sowie Eintritt und Löschdatum. Namen und Einzeltermine werden für das laufende und das vorausgehende Kalenderjahr behalten, ältere Tage nur als Teilnehmerzahl. Die Person erscheint nicht mehr unter den aktiven oder archivierten Teilnehmern.`,
    confirm: "Löschen",
    danger: true,
    onSubmit: () => {
      dialog = null;
      if (selectedId === personId) {
        selectedId = null;
        screen = "archive";
      }
      commit(deleteParticipant(db, personId, asOf(), todayIso()));
    },
  };
  render();
}

const cancelTexts = {
  now: "Die Kündigung kam vor der Verlängerung. Diese Karte wird nicht verlängert und nicht mehr abgerechnet.",
  next: "Die Verlängerung stand bei Eingang schon fest. Die aktuelle Karte wird noch abgerechnet, die Kündigung gilt für die folgende Karte.",
  goodwill: "Ausnahme: Die Karte wird trotzdem nicht verlängert und nicht mehr abgerechnet.",
};

function cancelPreview(cardId, dateValue, goodwill) {
  if (!dateValue) return "Bitte das Eingangsdatum wählen.";
  const [year, month, day] = dateValue.split("-").map(Number);
  return cancelTexts[cancellationOutcome(db, cardId, fromYMD(year, month, day), dateValue, goodwill)] || "";
}

function syncCancelPreview(form) {
  const preview = form.querySelector("[data-cancel-preview]");
  if (preview) preview.textContent = cancelPreview(form.dataset.card, form.cancelDate.value, form.goodwill.checked);
}

function askCancel(cardId) {
  const today = ymd(new Date());
  dialog = {
    title: "Kündigen",
    body: "Maßgeblich ist der Tag, an dem die Kündigung eingegangen ist.",
    card: cardId,
    fields: `<label>Kündigung eingegangen am</label>
      <input name="cancelDate" type="date" value="${today}" max="${today}" required>
      <label class="check-line"><input name="goodwill" type="checkbox"> Ausnahme: trotzdem nicht verlängern</label>
      <p class="muted" data-cancel-preview>${escapeHtml(cancelPreview(cardId, today, false))}</p>`,
    confirm: "Kündigung speichern",
    onSubmit: (data) => {
      const date = String(data.get("cancelDate") || "");
      if (!date) return;
      const [year, month, day] = date.split("-").map(Number);
      dialog = null;
      commit(cancelCard(db, cardId, fromYMD(year, month, day), asOf(), { date, goodwill: data.get("goodwill") === "on" }));
    },
  };
  render();
}

function downloadBackup() {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: "application/json" });
  const name = `YogaKarte-Sicherung-${ymd(new Date())}.json`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

async function restoreBackup(file) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed.participants || !parsed.cards) return;
    screen = "week";
    commit(normalizeAll(parsed));
  } catch {
    dialog = { title: "Sicherung", body: "Diese Datei lässt sich nicht lesen.", confirm: "Verstanden", onSubmit: () => { dialog = null; render(); } };
    render();
  }
}

async function importExcelFile(file) {
  if (!file) {
    dialog = { title: "Excel", body: "Die Datei wurde nicht übernommen. Bitte erneut wählen.", confirm: "Verstanden", onSubmit: () => { dialog = null; render(); } };
    render();
    return;
  }
  notice = "Die Excel-Datei wird gelesen…";
  render();
  try {
    const sheets = await readWorkbook(await file.arrayBuffer());
    const result = importSheets(db, sheets);
    notice = "";
    if (!result.summary.cards) {
      dialog = { title: "Excel", body: "In der Datei waren keine Karten ab 2022.", confirm: "Verstanden", onSubmit: () => { dialog = null; render(); } };
      render();
      return;
    }
    dialog = {
      title: "Excel eingelesen",
      body: `${result.summary.cards} Karten von ${result.summary.people} Personen, davon ${result.summary.open} noch offen. Die Zahlungsart steht nicht in der Tabelle, neue Personen sind auf Lastschrift gestellt.`,
      confirm: "Verstanden",
      onSubmit: () => { dialog = null; render(); },
    };
    screen = "week";
    commit(result.state);
  } catch {
    notice = "";
    dialog = { title: "Excel", body: "Diese Datei lässt sich nicht lesen. Es muss die Arbeitsmappe mit den Laufzeiten sein.", confirm: "Verstanden", onSubmit: () => { dialog = null; render(); } };
    render();
  }
}

async function shareExcel() {
  const bytes = workbookBytes(db, asOf());
  const file = new File([bytes], `YogaKarte-${ymd(new Date())}.xlsx`, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: "Yoga-Karten" });
      return;
    }
  } catch {
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(link.href);
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").then((registration) => registration.update());
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    if (!isProtected() || locked) return;
    hiddenAt = Date.now();
    document.body.classList.add("veiled");
    return;
  }
  if (!locked && hiddenAt && Date.now() - hiddenAt >= LOCK_AFTER_MS) lockApp();
  hiddenAt = null;
  document.body.classList.remove("veiled");
  if (!locked && todayKey() !== openedOn) {
    openedOn = todayKey();
    week = todayWeek();
    slotIndex = defaultSlotIndex();
    db = prepare(db);
    render();
  }
});

loadRecord().then((stored) => {
  if (isSealed(stored)) locked = true;
  else {
    db = stored ? prepare(stored) : emptyState();
    slotIndex = defaultSlotIndex();
  }
  render();
});
