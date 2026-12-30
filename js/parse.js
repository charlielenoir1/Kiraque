// Lecture des relevés bancaires (CSV et OFX) vers une liste d'opérations :
// { date: 'AAAA-MM-JJ', label, text, amount } — amount négatif = dépense.

export const normalize = (s) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

export function decodeBytes(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

export function parseAmount(raw) {
  let s = String(raw ?? '').replace(/[\s\u00a0\u202f']/g, '').replace(/[\u2212\u2013]/g, '-').replace(/€|EUR/gi, '');
  if (!/^[+-]?[\d.,]*\d[\d.,]*-?$/.test(s)) return null;
  const negative = s.startsWith('-') || s.endsWith('-');
  s = s.replace(/[+-]/g, '');
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  // Trois chiffres après l'unique séparateur : séparateur de milliers.
  const hasDecimals = last >= 0 && s.length - last - 1 !== 3;
  const value = hasDecimals
    ? Number(s.slice(0, last).replace(/[.,]/g, '') + '.' + s.slice(last + 1))
    : Number(s.replace(/[.,]/g, ''));
  return Number.isFinite(value) ? (negative ? -value : value) : null;
}

function splitDate(raw) {
  const s = String(raw ?? '').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/);
  if (m) return { iso: true, y: +m[1], a: +m[2], b: +m[3] };
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[T ].*)?$/);
  if (m) return { iso: false, y: m[3].length === 2 ? 2000 + +m[3] : +m[3], a: +m[1], b: +m[2] };
  return null;
}

export function parseDate(raw, monthFirst = false) {
  const p = splitDate(raw);
  if (!p) return null;
  const [month, day] = p.iso || monthFirst ? [p.a, p.b] : [p.b, p.a];
  const d = new Date(Date.UTC(p.y, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null;
}

export function parseRows(text, delimiter) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (c === delimiter) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}

const LABEL_HEADERS = [/^LIBELLE/, /^LABEL/, /^DESCRIPTION/, /^PARTNER NAME|^PAYEE|^BENEFICIAIRE/, /^INTITULE|^OPERATION|^NATURE|^DETAIL|^COMMUNICATION/];

function findColumns(rows) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const heads = rows[i].map(normalize);
    const find = (re, not) => heads.findIndex((h) => re.test(h) && !(not && not.test(h)));
    let date = find(/^DATE.*(OP|COMPTA)|COMPLETED DATE|BOOKING DATE/);
    if (date < 0) date = find(/\bDATE/);
    const debit = find(/^DEBIT/);
    const credit = find(/^CREDIT/);
    const amount = find(/^(MONTANT|AMOUNT)/, /ORIGIN|FOREIGN/);
    const labels = LABEL_HEADERS.flatMap((re) => heads.flatMap((h, j) => (re.test(h) && j !== date ? [j] : [])));
    if (date >= 0 && (amount >= 0 || debit >= 0) && labels.length) {
      return { start: i + 1, date, debit, credit, amount: debit >= 0 ? -1 : amount, labels };
    }
  }
  return inferColumns(rows);
}

// Certaines banques exportent sans ligne de titres : on déduit les colonnes du contenu.
function inferColumns(rows) {
  const start = rows.findIndex((r) => r.some((c) => splitDate(c)) && r.some((c) => !splitDate(c) && parseAmount(c) !== null));
  if (start < 0) return null;
  const data = rows.slice(start);
  const width = Math.max(...data.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, j) => {
    const cells = data.map((r) => r[j] ?? '').filter(Boolean);
    const share = (fn) => (cells.length ? cells.filter(fn).length / data.length : 0);
    return {
      j,
      date: share((c) => splitDate(c)),
      amount: share((c) => !splitDate(c) && /[.,]\d{2}\b/.test(c) && parseAmount(c) !== null),
      text: cells.filter((c) => /[a-z]/i.test(c)).reduce((n, c) => n + c.length, 0),
    };
  });
  const date = cols.find((c) => c.date > 0.7);
  const amount = cols.find((c) => c.amount > 0.7);
  const label = [...cols].sort((a, b) => b.text - a.text)[0];
  if (!date || !amount || !label?.text) return null;
  return { start, date: date.j, amount: amount.j, debit: -1, credit: -1, labels: [label.j] };
}

export function parseCsv(text) {
  const sample = text.split('\n').slice(0, 60).join('\n');
  const candidates = [';', '\t', ','].map((d) => {
    const rows = parseRows(text, d);
    return { rows, cols: findColumns(rows), n: sample.split(d).length };
  }).filter((c) => c.cols).sort((a, b) => b.cols.labels.length - a.cols.labels.length || b.n - a.n);
  if (!candidates.length) return [];

  const { rows, cols } = candidates[0];
  const data = rows.slice(cols.start);
  const parts = data.map((r) => splitDate(r[cols.date])).filter((p) => p && !p.iso);
  const monthFirst = parts.some((p) => p.b > 12) && !parts.some((p) => p.a > 12);

  const ops = [];
  for (const r of data) {
    const date = parseDate(r[cols.date], monthFirst);
    let amount;
    if (cols.debit >= 0) {
      const debit = parseAmount(r[cols.debit]);
      amount = debit ? -Math.abs(debit) : Math.abs(parseAmount(r[cols.credit]) ?? 0);
    } else amount = parseAmount(r[cols.amount]);
    const labels = cols.labels.map((j) => r[j]).filter(Boolean);
    if (date && amount && labels.length) ops.push({ date, label: labels[0], text: labels.join(' '), amount });
  }
  // Relevés de carte : les dépenses y sont parfois toutes notées en positif.
  if (cols.debit < 0 && ops.length && ops.every((o) => o.amount > 0)) ops.forEach((o) => { o.amount = -o.amount; });
  return ops;
}

export function parseOfx(text) {
  const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return text.split(/<STMTTRN>/i).slice(1).flatMap((block) => {
    const get = (tag) => unescape(block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i'))?.[1].trim() ?? '');
    const d = get('DTPOSTED');
    const date = parseDate(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);
    const amount = parseAmount(get('TRNAMT'));
    const labels = [get('NAME'), get('MEMO')].filter(Boolean);
    return date && amount && labels.length ? [{ date, label: labels[0], text: labels.join(' '), amount }] : [];
  });
}

export function parseStatement(buffer) {
  const head = new TextDecoder('latin1').decode(new Uint8Array(buffer).slice(0, 4));
  if (head.startsWith('%PDF')) throw new Error("Les PDF ne sont pas lisibles ici. Téléchargez le relevé en CSV ou OFX depuis votre banque.");
  if (head.startsWith('PK') || head.startsWith('\u00d0\u00cf')) throw new Error('Fichier Excel détecté. Enregistrez-le en CSV, puis réessayez.');
  const text = decodeBytes(buffer).replace(/^\ufeff/, '');
  const ops = /<STMTTRN>/i.test(text) ? parseOfx(text) : parseCsv(text);
  if (!ops.length) throw new Error('Aucune opération trouvée. Le fichier doit contenir une date, un libellé et un montant par ligne.');
  return ops;
}

// Réunit plusieurs relevés sans compter deux fois les périodes qui se chevauchent.
export function mergeStatements(lists) {
  const kept = new Map();
  for (const list of lists) {
    const byKey = groupBy(list, opKey);
    for (const [k, ops] of byKey) if (ops.length > (kept.get(k)?.length ?? 0)) kept.set(k, ops);
  }
  return [...kept.values()].flat().sort((a, b) => a.date.localeCompare(b.date));
}
const opKey = (o) => `${o.date}|${o.amount}|${normalize(o.label)}`;

export function groupBy(list, fn) {
  const map = new Map();
  for (const item of list) {
    const k = fn(item);
    if (map.has(k)) map.get(k).push(item);
    else map.set(k, [item]);
  }
  return map;
}
