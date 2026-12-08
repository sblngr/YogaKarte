import { formatWeek, weeksInYear } from "./isoWeek.js";
import {
  anzahlKw,
  evaluateCard,
  excludedKeys,
  extensionWeeks,
  noteForCard,
  projectEnd,
  simpleAnzahlFormula,
  successorOf,
} from "./model.js";
import { cancellations, droppedWeeks, finishedCards, newcomers } from "./stats.js";

const RHYTHM_COLUMN = { mi: "I", do: "J", beide: "K", garnicht: "L" };

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function columnName(index) {
  let n = index;
  let name = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function cell(ref, value, kind = "auto") {
  if (value == null || value === "") return "";
  if (kind === "formula") return `<c r="${ref}"><f>${escapeXml(value)}</f></c>`;
  if (typeof value === "number" && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
}

function sheetXml(rows) {
  const body = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((entry, columnIndex) => {
          if (!entry) return "";
          const ref = `${columnName(columnIndex + 1)}${rowIndex + 1}`;
          if (entry.formula) return cell(ref, entry.formula, "formula");
          return cell(ref, entry.value);
        })
        .join("");
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

function endCell(card, evaluation, rowNumber, weeksCell, weeksValue) {
  if (evaluation.end.year !== card.startYear || weeksValue !== weeksInYear(card.startYear)) {
    return { value: evaluation.end.year === card.startYear ? evaluation.end.week : formatWeek(evaluation.end) };
  }
  return { formula: `IF(C${rowNumber}+D${rowNumber}+25>${weeksCell},C${rowNumber}+D${rowNumber}+25-${weeksCell},C${rowNumber}+D${rowNumber}+25)` };
}

function startCell(card, currentYear) {
  if (card.startYear === currentYear) return { value: card.startWeek };
  return { value: formatWeek({ year: card.startYear, week: card.startWeek }) };
}

function personOf(state, card) {
  return state.participants.find((item) => item.id === card.participantId);
}

export function laufzeitenSheet(state, asOf) {
  const currentYear = asOf.year;
  const weeks = weeksInYear(currentYear);
  const header = ["Vorname", "Name", "Start", "+ Urlaub", "KW Ende", "", "besuchte Stunden", "", "Mi", "Do", "beide Tage", "gar nicht"].map((value) => ({ value }));
  const open = state.cards
    .filter((card) => !card.closed && evaluateCard(state, card, asOf).phase !== "endedNoCharge")
    .slice()
    .sort((a, b) => {
      const pa = personOf(state, a);
      const pb = personOf(state, b);
      return `${pa.lastName} ${pa.firstName}`.localeCompare(`${pb.lastName} ${pb.firstName}`, "de");
    });
  const rows = [header];
  open.forEach((card, index) => {
    const person = personOf(state, card);
    const evaluation = evaluateCard(state, card, asOf);
    const rowNumber = index + 2;
    const row = Array(14).fill(null);
    row[0] = { value: person.firstName };
    row[1] = { value: person.lastName };
    row[2] = startCell(card, currentYear);
    row[3] = { value: evaluation.extension };
    row[4] = card.startYear === currentYear ? endCell(card, evaluation, rowNumber, "$O$2", weeks) : { value: formatWeek(evaluation.end) };
    row[6] = { value: evaluation.attendanceCount };
    row[7] = { value: noteForCard(card) };
    const column = RHYTHM_COLUMN[person.rhythm] || "L";
    row[column.charCodeAt(0) - 65] = { value: "x" };
    rows.push(row);
  });
  while (rows.length < 8) rows.push([]);
  const urlaub = droppedWeeks(state, currentYear).map((item) => item.week).join(", ");
  rows[1][13] = { value: "KW/Jahr" };
  rows[1][14] = { value: weeks };
  rows[2][13] = { value: "Urlaub" };
  rows[2][14] = { value: urlaub };
  rows[4][13] = { value: "Mi" };
  rows[4][14] = { formula: `COUNTIF(I2:I200,"x")` };
  rows[5][13] = { value: "Do" };
  rows[5][14] = { formula: `COUNTIF(J2:J200,"x")` };
  rows[6][13] = { value: "beide Tage" };
  rows[6][14] = { formula: `COUNTIF(K2:K200,"x")` };
  rows[7][13] = { value: "gar nicht" };
  rows[7][14] = { formula: `COUNTIF(L2:L200,"x")` };
  return rows;
}

export function yearSheet(state, year, asOf) {
  const weeks = weeksInYear(year);
  const header = ["Vorname", "Name", "Start", "+ Urlaub", "KW Ende", "", "besuchte Stunden", "", "neu", "Anzahl KW"].map((value) => ({ value }));
  const cards = finishedCards(state, year, asOf);
  const rows = [header];
  cards.forEach((card, index) => {
    const person = personOf(state, card);
    const evaluation = evaluateCard(state, card, asOf);
    const successor = successorOf(state, card);
    const rowNumber = index + 2;
    const row = Array(16).fill(null);
    row[0] = { value: person.firstName };
    row[1] = { value: person.lastName };
    row[2] = { value: card.startWeek };
    row[3] = { value: extensionWeeks({ year: card.startYear, week: card.startWeek }, projectEnd({ year: card.startYear, week: card.startWeek }, excludedKeys(card, state)), excludedKeys(card, state)) };
    row[4] = endCell(card, evaluation, rowNumber, "$M$2", weeks);
    row[6] = { value: state.attendances.filter((item) => item.cardId === card.id && !item.pendingNext).length };
    row[7] = { value: noteForCard(card) };
    if (successor && simpleAnzahlFormula(card, successor, weeks)) {
      row[8] = { value: successor.startWeek };
      row[9] = { formula: `IF(ISBLANK(I${rowNumber}),"",IF(I${rowNumber}>C${rowNumber},I${rowNumber}-C${rowNumber},I${rowNumber}+$M$2-C${rowNumber}))` };
    } else if (successor) {
      row[8] = { value: formatWeek({ year: successor.startYear, week: successor.startWeek }) };
      row[9] = { value: anzahlKw(card, successor) };
    }
    rows.push(row);
  });
  while (rows.length < 12) rows.push([]);
  const price = state.settings.price ?? 179;
  rows[1][11] = { value: "KW/Jahr" };
  rows[1][12] = { value: weeks };
  rows[2][11] = { value: "Urlaub" };
  rows[2][12] = { value: droppedWeeks(state, year).map((item) => item.week).join(", ") };
  rows[4][11] = { value: "Karten gesamt" };
  rows[4][12] = { formula: "COUNTA(A2:A500)" };
  rows[5][11] = { value: "Einnahme" };
  rows[5][12] = { formula: `M5*${price}` };
  rows[7][11] = { value: "Mitglieder" };
  rows[8][11] = { value: "neu" };
  rows[8][12] = { value: newcomers(state, year).length };
  rows[9][11] = { value: "gekündigt" };
  rows[9][12] = { value: cancellations(state, year).length };
  rows[11][11] = { value: "Wochen/Karte" };
  rows[11][12] = { formula: `IF(COUNT(J2:J500)=0,"",SUM(J2:J500)/COUNT(J2:J500))` };
  return rows;
}

export function statistikSheet(years) {
  const header = [{ value: "" }, ...years.map((year) => ({ value: year }))];
  const labels = ["Anzahl 10er Karten", "ø Wochen/Karte", "Neuanmeldungen", "Kündigungen"];
  const refs = ["M5", "M12", "M9", "M10"];
  const rows = [header];
  labels.forEach((label, index) => {
    const row = [{ value: label }];
    years.forEach((year) => {
      const suffix = String(year).slice(2);
      row.push({ formula: `'${suffix}'!${refs[index]}` });
    });
    rows.push(row);
  });
  return rows;
}

export function workbookSheets(state, asOf) {
  const years = [...new Set(finishedCardsYears(state, asOf))].sort((a, b) => b - a);
  const sheets = [{ name: "Laufzeiten", rows: laufzeitenSheet(state, asOf) }];
  for (const year of years) sheets.push({ name: String(year).slice(2), rows: yearSheet(state, year, asOf) });
  if (years.length) sheets.push({ name: "Statistik", rows: statistikSheet(years) });
  return sheets;
}

function finishedCardsYears(state, asOf) {
  const years = [];
  for (const card of state.cards) {
    if (card.closed || evaluateCard(state, card, asOf).phase === "endedNoCharge") years.push(card.startYear);
  }
  return years;
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

function dosTime(date) {
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() / 2) & 31);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

export function zipStore(files, date = new Date()) {
  const { time, day } = dosTime(date);
  const parts = [];
  const central = [];
  let offset = 0;
  const encoder = new TextEncoder();
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.data === "string" ? encoder.encode(file.data) : file.data;
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, time, true);
    view.setUint16(12, day, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    parts.push(local, data);
    const cent = new Uint8Array(46 + name.length);
    const cv = new DataView(cent.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, day, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cent.set(name, 46);
    central.push(cent);
    offset += local.length + data.length;
  }
  const centralStart = offset;
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralStart, true);
  const blobParts = [...parts, ...central, end];
  const total = blobParts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of blobParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function contentTypes(count) {
  const overrides = Array.from({ length: count }, (_, index) =>
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>`;
}

function workbookXml(names) {
  const sheets = names
    .map((name, index) => `<sheet name="${escapeXml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets}</sheets></workbook>`;
}

function rels(count) {
  const items = Array.from({ length: count }, (_, index) =>
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`;
}

export function workbookBytes(state, asOf) {
  const sheets = workbookSheets(state, asOf);
  const files = [
    { name: "[Content_Types].xml", data: contentTypes(sheets.length) },
    {
      name: "_rels/.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    { name: "xl/workbook.xml", data: workbookXml(sheets.map((sheet) => sheet.name)) },
    { name: "xl/_rels/workbook.xml.rels", data: rels(sheets.length) },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: sheetXml(sheet.rows) })),
  ];
  return zipStore(files);
}

export function plainRows(rows) {
  return rows.map((row) => row.map((entry) => (entry?.formula ? `=${entry.formula}` : entry?.value ?? "")));
}
