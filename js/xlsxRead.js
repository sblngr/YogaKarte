/** Liest die Arbeitsblätter einer xlsx-Datei. Zellen ohne Wert werden ausgelassen. */

export async function readWorkbook(bytes) {
  const files = await unzip(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const shared = parseSharedStrings(decode(files.get("xl/sharedStrings.xml")));
  const rels = decode(files.get("xl/_rels/workbook.xml.rels"));
  const targets = new Map();
  for (const match of rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="([^"]+)"/g)) {
    const id = match[1] || match[4];
    const target = (match[2] || match[3]).replace(/^\//, "");
    targets.set(id, target.startsWith("xl/") ? target : `xl/${target.replace(/^\.\//, "")}`);
  }
  const workbook = decode(files.get("xl/workbook.xml"));
  const sheets = {};
  for (const match of workbook.matchAll(/<sheet\b([^>]*)\/>/g)) {
    const attrs = match[1];
    const name = decodeXml(/name="([^"]*)"/.exec(attrs)?.[1] || "");
    const id = /r:id="([^"]+)"/.exec(attrs)?.[1];
    const path = targets.get(id);
    if (!name || !path || !files.has(path)) continue;
    sheets[name] = parseSheet(decode(files.get(path)), shared);
  }
  return sheets;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const strings = [];
  for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    strings.push([...item[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => decodeXml(part[1])).join(""));
  }
  return strings;
}

function parseSheet(xml, shared) {
  const rows = new Map();
  let index = 0;
  while (index < xml.length) {
    const at = xml.indexOf("<c", index);
    if (at === -1) break;
    if (xml[at + 2] !== " " && xml[at + 2] !== ">") {
      index = at + 2;
      continue;
    }
    const gt = xml.indexOf(">", at);
    if (gt === -1) break;
    const open = xml.slice(at, gt + 1);
    const ref = /r="([A-Z]+)(\d+)"/.exec(open);
    if (open.endsWith("/>") || !ref) {
      index = gt + 1;
      continue;
    }
    const close = xml.indexOf("</c>", gt);
    if (close === -1) break;
    const type = /t="([^"]+)"/.exec(open)?.[1] || "";
    const body = xml.slice(gt + 1, close);
    const inline = /<is>([\s\S]*?)<\/is>/.exec(body);
    const stored = /<v>([\s\S]*?)<\/v>/.exec(body);
    let value = null;
    if (inline) {
      value = [...inline[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => decodeXml(part[1])).join("");
    } else if (stored) {
      const raw = decodeXml(stored[1]);
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (/^-?\d+$/.test(raw)) value = Number(raw);
      else if (/^-?\d+\.\d+$/.test(raw)) value = Number(raw);
      else value = raw;
    }
    if (value != null && value !== "") {
      const row = rows.get(ref[2]) || {};
      row[ref[1]] = value;
      rows.set(ref[2], row);
    }
    index = close + 4;
  }
  return [...rows.keys()]
    .sort((a, b) => Number(a) - Number(b))
    .map((key) => ({ row: Number(key), cells: rows.get(key) }));
}

function decode(bytes) {
  if (!bytes) return "";
  return new TextDecoder().decode(bytes);
}

function decodeXml(value) {
  return String(value)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

async function unzip(view) {
  const files = new Map();
  const dataView = new DataView(view.buffer, view.byteOffset, view.byteLength);
  let offset = 0;
  while (offset + 30 <= view.length && dataView.getUint32(offset, true) === 0x04034b50) {
    const method = dataView.getUint16(offset + 8, true);
    const compressedSize = dataView.getUint32(offset + 18, true);
    const nameLength = dataView.getUint16(offset + 26, true);
    const extraLength = dataView.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = new TextDecoder().decode(view.subarray(nameStart, nameStart + nameLength));
    const dataStart = nameStart + nameLength + extraLength;
    const data = view.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) files.set(name, data);
    else if (method === 8) files.set(name, await inflate(data));
    offset = dataStart + compressedSize;
  }
  return files;
}

async function inflate(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
