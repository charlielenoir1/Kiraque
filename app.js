// Kiraque : toute l'application tient dans ce fichier.

/* ========== Lecture des relevés bancaires ========== */

// Lecture des relevés bancaires (CSV et OFX) vers une liste d'opérations :
// { date: 'AAAA-MM-JJ', label, text, amount } — amount négatif = dépense.

const normalize = (s) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

function decodeBytes(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

function parseAmount(raw) {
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

function parseDate(raw, monthFirst = false) {
  const p = splitDate(raw);
  if (!p) return null;
  const [month, day] = p.iso || monthFirst ? [p.a, p.b] : [p.b, p.a];
  const d = new Date(Date.UTC(p.y, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null;
}

function parseRows(text, delimiter) {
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

function parseCsv(text) {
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

function parseOfx(text) {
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

function parseStatement(buffer) {
  const head = new TextDecoder('latin1').decode(new Uint8Array(buffer).slice(0, 4));
  if (head.startsWith('%PDF')) throw new Error("Les PDF ne sont pas lisibles ici. Téléchargez le relevé en CSV ou OFX depuis votre banque.");
  if (head.startsWith('PK') || head.startsWith('\u00d0\u00cf')) throw new Error('Fichier Excel détecté. Enregistrez-le en CSV, puis réessayez.');
  const text = decodeBytes(buffer).replace(/^\ufeff/, '');
  const ops = /<STMTTRN>/i.test(text) ? parseOfx(text) : parseCsv(text);
  if (!ops.length) throw new Error('Aucune opération trouvée. Le fichier doit contenir une date, un libellé et un montant par ligne.');
  return ops;
}

// Réunit plusieurs relevés sans compter deux fois les périodes qui se chevauchent.
function mergeStatements(lists) {
  const kept = new Map();
  for (const list of lists) {
    const byKey = groupBy(list, opKey);
    for (const [k, ops] of byKey) if (ops.length > (kept.get(k)?.length ?? 0)) kept.set(k, ops);
  }
  return [...kept.values()].flat().sort((a, b) => a.date.localeCompare(b.date));
}
const opKey = (o) => `${o.date}|${o.amount}|${normalize(o.label)}`;

function groupBy(list, fn) {
  const map = new Map();
  for (const item of list) {
    const k = fn(item);
    if (map.has(k)) map.get(k).push(item);
    else map.set(k, [item]);
  }
  return map;
}

/* ========== Thèmes et services reconnus ========== */

// Services reconnus. `sure` : la marque ne vend que des abonnements, un seul
// prélèvement suffit donc à la proposer.
const CATEGORIES = ['Vidéo', 'Musique', 'Téléphone & internet', 'Logiciels & cloud', 'Presse & lecture', 'Jeux', 'Sport & bien-être', 'Énergie & eau', 'Assurances', 'Transports', 'Banque', 'Livraison & achats', 'Crédits', 'Autre'];
// Ordre des tranches du demi-cercle et des couleurs --s1 à --s14 de style.css.
// Il écarte les teintes proches (daltonisme compris) : ajouter un thème à la fin, avec sa couleur.
const THEME_ORDER = ['Crédits', 'Énergie & eau', 'Téléphone & internet', 'Logiciels & cloud', 'Vidéo', 'Musique', 'Assurances', 'Sport & bien-être', 'Jeux', 'Transports', 'Livraison & achats', 'Banque', 'Presse & lecture', 'Autre'];
const SPACES = { perso: 'Perso', famille: 'Famille' };

const list = (category, entries) => entries.map(([name, re, sure = false]) => ({ name, re, sure, category }));

const CATALOG = [
  ...list('Vidéo', [
    ['Netflix', /\bNETFLIX/, true], ['Disney+', /\bDISNEY ?(PLUS|\+)/, true], ['Canal+', /\bCANAL ?(\+|PLUS)/, true],
    ['Prime Video', /\bPRIME VIDEO/], ['YouTube Premium', /\bYOUTUBE/], ['Max', /\bHBO ?MAX/, true],
    ['Paramount+', /\bPARAMOUNT ?(\+|PLUS)/, true], ['Crunchyroll', /\bCRUNCHYROLL/, true], ['ADN', /\bANIME DIGITAL NETWORK/, true],
    ['Molotov', /\bMOLOTOV/, true], ['beIN Sports', /\bBEIN\b/, true], ['DAZN', /\bDAZN\b/, true], ['UGC Illimité', /\bUGC ILLIMITE/, true],
  ]),
  ...list('Musique', [
    ['Spotify', /\bSPOTIFY/, true], ['Deezer', /\bDEEZER/, true], ['Qobuz', /\bQOBUZ/], ['Audible', /\bAUDIBLE/, true], ['Tidal', /\bTIDAL\b/, true],
  ]),
  ...list('Téléphone & internet', [
    ['Free Mobile', /\bFREE MOBILE/, true], ['Freebox', /\bFREEBOX|\bFREE (TELECOM|HAUT DEBIT)/, true], ['Sosh', /\bSOSH\b/, true],
    ['Orange', /^ORANGE\b|\bORANGE (SA|FRANCE|MOBILE|INTERNET)\b/], ['SFR', /\bSFR\b/], ['RED by SFR', /\bRED BY SFR/, true],
    ['Bouygues Telecom', /\bBOUYGUES TEL/, true], ['Prixtel', /\bPRIXTEL/, true], ['NRJ Mobile', /\bNRJ MOBILE/, true], ['La Poste Mobile', /\bLA POSTE MOBILE/, true],
  ]),
  ...list('Logiciels & cloud', [
    ['Claude', /\bANTHROPIC|\bCLAUDE\.AI/, true], ['ChatGPT', /\bOPENAI|\bCHATGPT/, true], ['Adobe', /\bADOBE/, true], ['Microsoft', /\bMICROSOFT/],
    ['Google One', /\bGOOGLE ?\*? ?ONE\b/, true], ['Google', /\bGOOGLE/], ['Apple', /\bAPPLE\.COM|\bITUNES/], ['Dropbox', /\bDROPBOX/, true],
    ['Notion', /\bNOTION\b/, true], ['Canva', /\bCANVA\b/, true], ['GitHub', /\bGITHUB/, true], ['NordVPN', /\bNORDVPN/, true],
    ['1Password', /\b1PASSWORD/, true], ['Dashlane', /\bDASHLANE/, true], ['OVHcloud', /\bOVH/],
  ]),
  ...list('Presse & lecture', [
    ['Le Monde', /\bLE MONDE\b|\bLEMONDE/], ['Le Figaro', /\bFIGARO/], ['Mediapart', /\bMEDIAPART/, true], ["L'Équipe", /\bL.?EQUIPE\b/],
    ['Libération', /\bLIBERATION\b/], ['Cafeyn', /\bCAFEYN/, true], ['Kindle Unlimited', /\bKINDLE UNL/, true],
  ]),
  ...list('Jeux', [
    ['PlayStation', /\bPLAYSTATION/], ['Xbox', /\bXBOX/], ['Nintendo', /\bNINTENDO/], ['EA Play', /\bEA PLAY/, true],
  ]),
  ...list('Sport & bien-être', [
    ['Basic-Fit', /\bBASIC.?FIT/, true], ['Fitness Park', /\bFITNESS PARK/, true], ["L'Orange Bleue", /\bL.?ORANGE BLEUE/, true], ['Keepcool', /\bKEEP ?COOL/, true],
    ['Neoness', /\bNEONESS/, true], ['ClassPass', /\bCLASSPASS/, true], ['Strava', /\bSTRAVA/, true], ['Headspace', /\bHEADSPACE/, true], ['Gymlib', /\bGYMLIB/, true],
  ]),
  ...list('Énergie & eau', [
    ['EDF', /\bEDF\b/], ['Engie', /\bENGIE\b/], ['TotalEnergies', /\bTOTAL ?ENERGIES (ELEC|GAZ)/], ['Octopus Energy', /\bOCTOPUS ENERGY/],
    ['Ekwateur', /\bEKWATEUR/], ['Veolia', /\bVEOLIA/], ['Suez', /\bSUEZ\b/],
  ]),
  ...list('Assurances', [
    ['MAIF', /\bMAIF\b/], ['MACIF', /\bMACIF\b/], ['Matmut', /\bMATMUT/], ['MMA', /\bMMA\b/], ['AXA', /\bAXA\b/], ['Allianz', /\bALLIANZ/], ['GMF', /\bGMF\b/],
    ['Groupama', /\bGROUPAMA/], ['Direct Assurance', /\bDIRECT ASSURANCE/], ['Alan', /\bALAN (SA|ASSURANCE)/], ['Luko', /\bLUKO\b/], ['MGEN', /\bMGEN\b/], ['Harmonie Mutuelle', /\bHARMONIE MUT/],
  ]),
  ...list('Transports', [
    ['Navigo', /\bNAVIGO|\bCOMUTITRES/, true], ['TGV Max', /\bTGV ?MAX|\bMAX JEUNE/, true], ['Vélib’', /\bVELIB|\bSMOVENGO/], ['Ulys', /\bULYS\b/], ['Bip&Go', /\bBIP ?(&|AND) ?GO/],
  ]),
  ...list('Livraison & achats', [
    ['Amazon Prime', /\b(AMAZON|AMZN).{0,6}PRIME/, true], ['Uber One', /\bUBER ?\*? ?ONE\b/, true], ['Deliveroo Plus', /\bDELIVEROO PLUS/, true], ['HelloFresh', /\bHELLOFRESH/],
  ]),
  ...list('Banque', [['Cotisation bancaire', /\bCOTIS(ATION)?\b.*\b(CARTE|CB|VISA|MASTERCARD|COMPTE|OFFRE|ESPRIT|BANC)|\bFRAIS TENUE/]]),
];

/* ========== Détection des paiements récurrents ========== */

const DAY = 86400000;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

const FREQUENCIES = {
  weekly: { days: 7, tol: 1, perYear: 52, label: 'Hebdomadaire', unit: 'semaine' },
  monthly: { days: 30.4, tol: 5, perYear: 12, label: 'Mensuel', unit: 'mois' },
  quarterly: { days: 91, tol: 9, perYear: 4, label: 'Trimestriel', unit: 'trimestre' },
  semiannual: { days: 182, tol: 12, perYear: 2, label: 'Semestriel', unit: 'semestre' },
  yearly: { days: 365, tol: 20, perYear: 1, label: 'Annuel', unit: 'an' },
};

// Virements, retraits, crédits, loyer, impôts : récurrents, mais pas des abonnements.
const EXCLUDED = /^(VIR|VIREMENT|VRT|RETRAIT|CHEQUE|CHQ|REMISE)\b|\b(DAB|PRET|ECHEANCE (DE )?CREDIT|LOYER|EPARGNE|LIVRET|DGFIP|IMPOTS?|TRESOR PUBLIC|URSSAF)\b/;
const NOISE = new Set('PRLV PRELEVEMENT PRELEVT SEPA PAIEMENT PAR PSC ACHAT ACHATS CARTE CB FACTURE FACT EUROPEEN EMIS RECURRENT RECU VERS POUR REF MANDAT MDT ID NUM NO ICS RUM ECH SAS SA SARL EUR FR FRA FRANCE WWW COM PAYPAL INTERNET'.split(' '));

const ARTICLES = new Set(['DU', 'DE', 'DES', 'LA', 'LE', 'LES']);

function identify(op) {
  const text = normalize(op.text);
  const label = normalize(op.label);
  const known = CATALOG.find((c) => c.re.test(label)) ?? CATALOG.find((c) => c.re.test(text));
  if (known) return { key: known.name, name: known.name, category: known.category, known: true, sure: known.sure };
  if (EXCLUDED.test(label) || EXCLUDED.test(text)) return null;
  const words = [];
  let significant = 0;
  for (const w of label.replace(/[^A-Z0-9&]+/g, ' ').split(' ')) {
    if (w.length < 2 || /\d/.test(w) || NOISE.has(w)) continue;
    words.push(w);
    if (!ARTICLES.has(w) && ++significant === 3) break;
  }
  while (ARTICLES.has(words.at(-1))) words.pop();
  if (!words.length) return null;
  const key = words.join(' ');
  return { key, name: key.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()), category: 'Autre', known: false, sure: false };
}

function findFrequency(ops) {
  const gaps = ops.slice(1).map((o, i) => daysBetween(ops[i].date, o.date));
  if (!gaps.length) return null;
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  for (const [id, f] of Object.entries(FREQUENCIES)) {
    if (Math.abs(median - f.days) > f.tol) continue;
    const hits = (k) => gaps.filter((g) => Math.abs(g - k * f.days) <= f.tol).length;
    const regular = hits(1);
    // Une échéance manquante de temps en temps est tolérée.
    if (regular / gaps.length >= 0.7 && (regular + hits(2)) / gaps.length >= 0.85) return id;
  }
  return null;
}

const cost = (o) => -o.amount;
const spread = (ops) => Math.max(...ops.map(cost)) / Math.min(...ops.map(cost));

// Un même marchand peut porter plusieurs abonnements (Apple, Google…).
function splitSeries(ops, maxSpread) {
  if (spread(ops) <= maxSpread && findFrequency(ops)) return [ops];
  const clusters = [];
  for (const op of ops) {
    const c = clusters.find((k) => Math.abs(cost(k[0]) - cost(op)) <= cost(k[0]) * 0.02);
    if (c) c.push(op);
    else clusters.push([op]);
  }
  // Recolle une série dont le prix a changé en cours de route.
  const series = [];
  for (const c of clusters) {
    const before = series.find((s) => s.at(-1).date < c[0].date && s.length > 1 && spread([s.at(-1), c[0]]) <= 1.5 && findFrequency([...s, ...c]));
    if (before) before.push(...c);
    else series.push([...c]);
  }
  return series;
}

function describe(id, ops, frequency, end) {
  const amounts = ops.map(cost);
  const last = amounts.at(-1);
  const changes = amounts.slice(1).filter((a, i) => a !== amounts[i]).length;
  const variable = ops.length >= 3 && changes > (ops.length - 1) / 2;
  const recent = amounts.slice(-12);
  const amount = variable ? recent.reduce((a, b) => a + b, 0) / recent.length : last;
  const previous = variable ? null : amounts.findLast((a) => a !== last) ?? null;
  const f = FREQUENCIES[frequency];
  const enough = id.known ? ops.length >= 2 : ops.length >= 3 || (frequency === 'yearly' && ops.length === 2);
  return {
    key: id.key, name: id.name, category: id.category, frequency,
    amount: Math.round(amount * 100) / 100, previousAmount: previous, variable,
    count: ops.length, firstDate: ops[0].date, lastDate: ops.at(-1).date,
    ended: daysBetween(ops.at(-1).date, end) > f.days + f.tol * 2 + 5,
    confident: enough && !(variable && !id.known),
  };
}

function detectSubscriptions(ops) {
  if (!ops.length) return [];
  const sorted = [...ops].sort((a, b) => a.date.localeCompare(b.date));
  const end = sorted.at(-1).date;
  const tagged = sorted.filter((o) => o.amount < 0).map((op) => ({ op, id: identify(op) })).filter((t) => t.id);

  const found = [];
  for (const group of groupBy(tagged, (t) => t.id.key).values()) {
    const { id } = group[0];
    const all = group.map((t) => t.op);
    const before = found.length;
    for (const series of splitSeries(all, id.known ? 3 : 1.5)) {
      const frequency = findFrequency(series);
      if (!frequency) continue;
      if (!id.known && series.length === 2 && spread(series) > 1) continue;
      found.push(describe(id, series, frequency, end));
    }
    if (found.length === before && id.sure) {
      found.push({ ...describe(id, all.slice(-1), 'monthly', end), confident: false });
    }
  }
  return found.sort((a, b) => yearlyCost(b) - yearlyCost(a));
}

const yearlyCost = (s) => s.amount * FREQUENCIES[s.frequency].perYear;
const monthlyCost = (s) => yearlyCost(s) / 12;

/* ========== Échéances, totaux, sauvegarde ========== */

const MONTHS = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12 };
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

function step(from, frequency, n) {
  const d = new Date(from + 'T00:00:00Z');
  if (frequency === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * n);
  else {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + MONTHS[frequency] * n);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
  }
  return d.toISOString().slice(0, 10);
}

const isCredit = (name) => /^CREDITS?\b/.test(normalize(name));
const isActive = (sub, today) => !sub.cancelledOn && !(sub.endDate && sub.endDate < today);

// Première échéance à partir d'aujourd'hui, strictement après le dernier paiement.
function nextCharge(sub, today) {
  const { lastDate, endDate, frequency } = sub;
  if (lastDate) {
    let n = 1, date;
    do date = step(lastDate, frequency, n++); while (date < today);
    return endDate && date > endDate ? null : date;
  }
  if (!endDate || endDate < today) return null;
  // Sans dernier paiement connu, on remonte depuis la date de fin.
  let n = 0;
  while (step(endDate, frequency, n - 1) >= today) n--;
  return step(endDate, frequency, n);
}

// Échéances restantes d'un crédit, jusqu'à sa date de fin incluse.
function remaining(sub, today) {
  const next = sub.endDate ? nextCharge(sub, today) : null;
  if (!next) return { count: 0, amount: 0 };
  const from = sub.lastDate ?? sub.endDate;
  const direction = sub.lastDate ? 1 : -1;
  let count = 0;
  for (let n = sub.lastDate ? 1 : 0; ; n += direction) {
    const date = step(from, sub.frequency, n);
    if (direction > 0 ? date > sub.endDate : date < next) break;
    if (date >= next) count++;
  }
  return { count, amount: Math.round(count * sub.amount * 100) / 100 };
}

function totals(subs, today) {
  const yearly = subs.filter((s) => isActive(s, today)).reduce((n, s) => n + yearlyCost(s), 0);
  return { yearly, monthly: yearly / 12 };
}

// Compare les abonnements détectés à ceux déjà suivis et propose une action pour chacun.
function planImport(subs, candidates) {
  const free = new Set(subs);
  return candidates.map((c) => {
    const match = [...free].filter((s) => s.key === c.key && s.frequency === c.frequency && Math.max(s.amount, c.amount) / Math.min(s.amount, c.amount) <= 1.7)
      .sort((a, b) => Math.abs(a.amount - c.amount) - Math.abs(b.amount - c.amount))[0];
    if (!match) return { action: 'add', candidate: c, selected: c.confident && !c.ended };
    free.delete(match);
    const base = { candidate: c, match };
    if (match.cancelledOn) return c.lastDate > match.cancelledOn ? { ...base, action: 'reopen', selected: false } : { ...base, action: 'none', selected: false };
    if (match.lastDate && c.lastDate < match.lastDate) return { ...base, action: 'none', selected: false };
    if (c.ended) return { ...base, action: 'close', selected: false };
    if (c.amount !== match.amount) return { ...base, action: 'price', selected: true };
    return { ...base, action: c.lastDate === match.lastDate ? 'none' : 'date', selected: c.lastDate !== match.lastDate };
  });
}

function applyPlan(subs, plan, newId) {
  const next = subs.map((s) => ({ ...s }));
  for (const { action, candidate: c, match, selected } of plan) {
    if (!selected || action === 'none') continue;
    if (action === 'add') {
      next.push({ id: newId(), key: c.key, name: c.name, category: c.category, frequency: c.frequency, amount: c.amount,
        previousAmount: c.previousAmount, variable: c.variable, lastDate: c.lastDate, cancelledOn: null, space: 'perso', endDate: null });
      continue;
    }
    const s = next.find((x) => x.id === match.id);
    if (action === 'close') { s.cancelledOn = c.lastDate; continue; }
    if (action === 'reopen') s.cancelledOn = null;
    if (c.amount !== s.amount) s.previousAmount = c.variable ? null : s.amount;
    Object.assign(s, { amount: c.amount, variable: c.variable, lastDate: c.lastDate });
  }
  return next;
}

// Valide une sauvegarde avant de remplacer les données.
function readBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("Ce fichier n'est pas une sauvegarde de l'application."); }
  if (!Array.isArray(data?.subscriptions)) throw new Error("Ce fichier n'est pas une sauvegarde de l'application.");
  return data.subscriptions.map((s, i) => {
    if (!s || typeof s.name !== 'string' || !s.name || !(Number.isFinite(s.amount) && s.amount > 0) || !Object.hasOwn(FREQUENCIES, s.frequency)) {
      throw new Error(`Sauvegarde illisible : l'abonnement n° ${i + 1} est incomplet.`);
    }
    return {
      id: String(s.id ?? `r${i}`), key: String(s.key ?? s.name), name: s.name, frequency: s.frequency, amount: s.amount,
      category: CATEGORIES.includes(s.category) ? s.category : 'Autre',
      previousAmount: Number.isFinite(s.previousAmount) ? s.previousAmount : null, variable: Boolean(s.variable),
      lastDate: isDate(s.lastDate) ? s.lastDate : null, cancelledOn: isDate(s.cancelledOn) ? s.cancelledOn : null,
      space: Object.hasOwn(SPACES, s.space) ? s.space : 'perso', endDate: isDate(s.endDate) ? s.endDate : null,
    };
  });
}

/* ========== Simulation de départ ========== */

const FAMILY = new Set(['EDF', 'Netflix', 'Amazon Prime', 'Les Paniers Du Coin']);

// Abonnements fictifs, obtenus en passant le relevé fictif dans la vraie détection.
function simulatedSubscriptions(today) {
  const plan = planImport([], detectSubscriptions(parseCsv(exampleStatement(today)))).map((p) => ({ ...p, selected: true }));
  let n = 0;
  const subs = applyPlan([], plan, () => `sim${n++}`).map((s, i) => ({
    ...s,
    space: FAMILY.has(s.name) ? 'famille' : 'perso',
    cancelledOn: plan[i].candidate.ended ? s.lastDate : null,
  }));
  const [year, month] = today.split('-').map(Number);
  const endDate = new Date(Date.UTC(year + 2, month + 1, 10)).toISOString().slice(0, 10);
  return [...subs, { id: 'sim-credit', key: 'Crédit auto', name: 'Crédit auto', category: 'Crédits', frequency: 'monthly', amount: 189,
    previousAmount: null, variable: false, lastDate: null, cancelledOn: null, space: 'famille', endDate }];
}

// Relevé fictif sur 13 mois se terminant à la date donnée.
function exampleStatement(end) {
  const [y, m, d] = end.split('-').map(Number);
  const lines = [];
  const add = (back, day, label, amount) => {
    const date = new Date(Date.UTC(y, m - 1 - back, day));
    if (date <= Date.UTC(y, m - 1, d)) lines.push([date, label, amount]);
  };
  for (let i = 13; i >= 0; i--) {
    add(i, 3, 'PRLV SEPA FREE MOBILE', -19.99);
    add(i, 5, 'PRLV SEPA EDF CLIENTS PARTICULIERS', -(58 + ((i * 7) % 23)));
    add(i, 8, 'CARTE NETFLIX.COM', i > 4 ? -13.49 : -14.99);
    add(i, 12, 'CARTE SPOTIFY P2F4A1', -12.14);
    add(i, 15, 'PRLV SEPA BASIC FIT FRANCE', -24.99);
    add(i, 18, 'CARTE APPLE.COM/BILL', -2.99);
    add(i, 21, 'CARTE LES PANIERS DU COIN', -29.9);
    add(i, 1, 'VIR SEPA LOYER', -780);
    add(i, 4 + (i % 9), 'CARTE BOULANGERIE MARTIN', -(3 + (i % 5)));
    add(i, 9 + ((i * 5) % 13), 'CARTE SUPERMARCHE', -(40 + ((i * 17) % 60)));
    add(i, 28, 'VIR SALAIRE', 2150);
    if (i > 6) add(i, 10, 'CARTE DEEZER', -11.99);
  }
  add(13, 20, 'CARTE AMAZON PRIME FR', -69.9);
  add(1, 20, 'CARTE AMAZON PRIME FR', -69.9);
  const rows = lines.sort((a, b) => a[0] - b[0])
    .map(([date, label, amount]) => `${date.toISOString().slice(0, 10)};${label};${amount.toFixed(2).replace('.', ',')}`);
  return ['Date;Libellé;Montant', ...rows].join('\n');
}

/* ========== Interface ========== */

// Clé distincte : les données fictives ne se mêleront pas aux vraies plus tard.
// À augmenter à chaque mise en ligne, avec les « ?v= » de index.html (vérifié par les tests).
const VERSION = 33;
const STORE = 'abonnements.simulation.v1';
const SORT_STORE = 'abonnements.tri';
const VIEW_STORE = 'abonnements.partie';
const PERIOD_STORE = 'abonnements.periode';
// Période dans laquelle tous les coûts sont affichés.
const PERIODS = { mois: { frequency: 'monthly', cost: monthlyCost }, an: { frequency: 'yearly', cost: yearlyCost } };
const VIEWS = { ...SPACES, tout: 'Cumul' };
const $ = (id) => document.getElementById(id);
const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const money = (n) => euro.format(n);
const showDate = (iso, opts = { day: 'numeric', month: 'long' }) => new Date(iso + 'T00:00:00Z').toLocaleDateString('fr-FR', { ...opts, timeZone: 'UTC' });
const longDate = (iso) => showDate(iso, { day: 'numeric', month: 'long', year: 'numeric' });
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null));
  return node;
}

let subs = load();
let editing = null;
let view = 'tout';
let period = 'mois';
const periodCost = (s) => PERIODS[period].cost(s);

function load() {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? readBackup(raw) : simulatedSubscriptions(today());
  } catch {
    return simulatedSubscriptions(today());
  }
}
function save(next) {
  subs = next;
  try {
    localStorage.setItem(STORE, JSON.stringify({ version: 1, subscriptions: subs }));
  } catch {
    say("L'enregistrement a échoué : le stockage du navigateur est plein ou désactivé.", true);
  }
  render();
}
let messageTimer;
function say(text, error = false) {
  clearTimeout(messageTimer);
  $('message').textContent = text;
  $('message').className = error ? 'error' : '';
  $('message').hidden = !text;
  if (text) messageTimer = setTimeout(() => say(''), error ? 15000 : 8000);
}
function sayWithUndo(text, undo) {
  say(text);
  const button = el('button', { type: 'button', textContent: 'Annuler' });
  button.addEventListener('click', () => { say(''); undo(); });
  $('message').append(button);
}

/* ---------- Affichage ---------- */

function row(s, max, showCategory = true) {
  const f = FREQUENCIES[s.frequency];
  const now = today();
  const active = isActive(s, now);
  const next = active ? nextCharge(s, now) : null;
  const left = active && s.endDate ? remaining(s, now) : null;
  const tag = view === 'tout' && SPACES[s.space];
  const detail = s.cancelledOn ? [tag, `Résilié, ${longDate(s.cancelledOn)}`].filter(Boolean).join(' · ')
    : !active ? [tag, `Terminé, ${longDate(s.endDate)}`].filter(Boolean).join(' · ') : [tag, showCategory && s.category, next && `${tag || showCategory ? 'prochain' : 'Prochain'} le ${showDate(next)}`].filter(Boolean).join(' · ');
  const share = el('span', { className: 'share' });
  share.style.width = !active ? '0' : `${(periodCost(s) / max) * 100}%`;
  const rise = active && s.previousAmount && s.previousAmount < s.amount;
  const button = el('button', { type: 'button' },
    el('span', { className: 'name', textContent: s.name }),
    el('span', { className: 'price', textContent: `${s.variable ? '≈ ' : ''}${money(periodCost(s))} / ${period}` }),
    el('span', { className: 'muted', textContent: detail }),
    // Montant réellement prélevé, s'il ne l'est pas à cette période.
    el('span', { className: 'muted', textContent: s.frequency === PERIODS[period].frequency ? '' : `${money(s.amount)} / ${f.unit}` }),
    left?.count ? el('span', { className: 'muted left', textContent: `Jusqu’au ${longDate(s.endDate)} · reste ${plural(left.count, 'échéance')}, ${money(left.amount)}` }) : null,
    rise ? el('span', { className: 'warn', textContent: `En hausse : ${money(s.previousAmount)} auparavant` }) : null,
    share);
  button.addEventListener('click', () => openEditor(s));
  const behind = el('span', { className: 'behind', textContent: 'Supprimer' });
  behind.setAttribute('aria-hidden', 'true');
  const li = el('li', {}, behind, button);
  swipeToDelete(li, button, () => removeWithUndo(s));
  return li;
}

// Glisser vers la gauche : au-delà du seuil, relâcher supprime la ligne.
function swipeToDelete(li, button, onDelete) {
  let start = null, dx = 0, dragging = false;
  const threshold = () => Math.min(li.offsetWidth * 0.3, 90);
  const reset = () => {
    start = null;
    dragging = false;
    li.classList.remove('dragging', 'ready');
    button.style.transform = '';
  };
  const begin = (x, y) => { start = { x, y }; dx = 0; };
  // Renvoie true tant que le geste est un glissement horizontal.
  const move = (clientX, clientY) => {
    if (!start) return false;
    const x = clientX - start.x, y = clientY - start.y;
    if (!dragging) {
      if (Math.hypot(x, y) < 6) return false;
      // Geste vertical ou vers la droite : on laisse la page défiler.
      if (x > 0 || Math.abs(x) < Math.abs(y)) { start = null; return false; }
      dragging = true;
      li.classList.add('dragging');
    }
    dx = Math.min(0, x);
    button.style.transform = `translateX(${dx}px)`;
    li.classList.toggle('ready', -dx >= threshold());
    return true;
  };
  const end = () => {
    if (!dragging) { start = null; return; }
    // Le relâchement peut aussi déclencher un clic, qui ne doit pas ouvrir la fiche.
    const block = (e) => { e.stopImmediatePropagation(); e.preventDefault(); };
    button.addEventListener('click', block, { capture: true, once: true });
    setTimeout(() => button.removeEventListener('click', block, { capture: true }), 50);
    const remove = -dx >= threshold();
    reset();
    if (remove) onDelete();
  };

  // Au doigt : preventDefault empêche le navigateur de prendre le geste pour un défilement.
  button.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) begin(e.touches[0].clientX, e.touches[0].clientY);
    else reset();
  }, { passive: true });
  button.addEventListener('touchmove', (e) => {
    if (move(e.touches[0].clientX, e.touches[0].clientY) && e.cancelable) e.preventDefault();
  }, { passive: false });
  button.addEventListener('touchend', end);
  button.addEventListener('touchcancel', reset);

  // À la souris.
  const mouse = (e) => e.pointerType === 'mouse';
  button.addEventListener('pointerdown', (e) => { if (mouse(e) && e.button === 0) begin(e.clientX, e.clientY); });
  button.addEventListener('pointermove', (e) => {
    if (mouse(e) && move(e.clientX, e.clientY)) button.setPointerCapture(e.pointerId);
  });
  button.addEventListener('pointerup', (e) => { if (mouse(e)) end(); });
  button.addEventListener('pointercancel', (e) => { if (mouse(e)) reset(); });
}

function removeWithUndo(s) {
  const index = subs.findIndex((x) => x.id === s.id);
  save(subs.filter((x) => x.id !== s.id));
  sayWithUndo(`${s.name} supprimé.`, () => save([...subs.slice(0, index), s, ...subs.slice(index)]));
}

const themeColor = (c) => `var(--s${THEME_ORDER.indexOf(c) + 1})`;
const dot = (c) => {
  const i = el('i', { className: 'dot' });
  i.style.background = themeColor(c);
  return i;
};
let theme = null;

// Tranche d'anneau entre deux fractions (0 à gauche, 1 à droite) du demi-cercle.
function slicePath(from, to) {
  const point = (r, f) => `${(100 - r * Math.cos(Math.PI * f)).toFixed(3)} ${(100 - r * Math.sin(Math.PI * f)).toFixed(3)}`;
  return `M${point(99, from)}A99 99 0 0 1 ${point(99, to)}L${point(66, to)}A66 66 0 0 0 ${point(66, from)}Z`;
}

function renderChart(perCategory, total) {
  // Tous les thèmes sont proposés ; un thème inutilisé vaut zéro et n'a pas de tranche.
  const parts = THEME_ORDER.map((c) => perCategory.find(([name]) => name === c) ?? [c, 0, []]);
  const selected = parts.find(([c]) => c === theme);
  const pick = (c) => { theme = theme === c ? null : c; renderChart(perCategory, total); };
  const share = (n) => n / (total || 1);
  const percent = (n) => share(n).toLocaleString('fr-FR', { style: 'percent', maximumFractionDigits: share(n) < 0.1 ? 1 : 0 });

  let start = 0;
  $('half').replaceChildren(...parts.filter(([, n]) => n > 0).map(([c, n]) => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', slicePath(start, start += n / total));
    path.style.fill = themeColor(c);
    path.classList.toggle('dim', Boolean(theme) && c !== theme);
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `${c} : ${money(n)} / ${period}`;
    path.append(title);
    path.addEventListener('click', () => pick(c));
    return path;
  }));

  if (!total) {
    const empty = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    empty.setAttribute('d', slicePath(0, 1));
    empty.classList.add('empty');
    $('half').append(empty);
  }

  const [name, sum, items] = selected ?? ['Total', total, []];
  $('half-text').replaceChildren(
    el('span', { textContent: name }),
    el('strong', { textContent: money(sum) }),
    el('span', { className: 'muted', textContent: `par ${period}${selected ? ` · ${percent(sum)}` : ''}` }));

  // Les boutons sont conservés d'un affichage à l'autre pour ne pas perdre le focus clavier.
  const old = new Map([...$('themes').children].map((b) => [b.dataset.theme, b]));
  $('themes').replaceChildren(...parts.map(([c, n]) => {
    const button = old.get(c) ?? el('button', { type: 'button' }, dot(c), c);
    button.dataset.theme = c;
    button.classList.toggle('unused', !n);
    button.setAttribute('aria-pressed', c === theme);
    button.onclick = () => { pick(c); button.focus({ preventScroll: true }); };
    return button;
  }));
  $('theme-items').hidden = !selected;
  $('theme-items').replaceChildren(...[...items].sort((a, b) => periodCost(b) - periodCost(a)).map((s) => el('li', {},
    el('span', { textContent: s.name }), el('span', { textContent: `${money(periodCost(s))} / ${period}` }))));
  if (selected && !items.length) $('theme-items').append(el('li', { className: 'muted', textContent: 'Aucun élément dans ce thème.' }));
}

function render() {
  const now = today();
  const inView = (s, v) => v === 'tout' || s.space === v;
  const visible = subs.filter((s) => inView(s, view));
  const active = visible.filter((s) => isActive(s, now));
  const cancelled = visible.filter((s) => !isActive(s, now));
  $('empty').hidden = subs.length > 0;
  $('content').hidden = subs.length === 0;

  const perYear = period === 'an';
  const totalOf = (list) => { const { monthly, yearly } = totals(list, now); return perYear ? yearly : monthly; };
  $('periods').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.period === period));
  $('views').querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.view === view);
    b.lastChild.textContent = money(totalOf(subs.filter((s) => inView(s, b.dataset.view))));
  });
  const t = totals(visible, now);
  $('total').replaceChildren(money(perYear ? t.yearly : t.monthly), el('small', { textContent: ` par ${period}` }));
  $('total-other').textContent = `soit ${perYear ? `${money(t.monthly)} par mois` : `${money(t.yearly)} par an`} pour ${plural(active.length, 'élément')}`;

  const soon = active.map((s) => ({ s, date: nextCharge(s, now) }))
    .filter((x) => x.date && daysBetween(now, x.date) <= 30).sort((a, b) => a.date.localeCompare(b.date));
  $('soon-section').hidden = !soon.length;
  $('soon').replaceChildren(...soon.map(({ s, date }) => el('li', {},
    el('time', { dateTime: date, textContent: showDate(date, { weekday: 'short', day: 'numeric', month: 'short' }) }),
    el('strong', { textContent: s.name }), el('span', { textContent: money(s.amount) }))));

  const perCategory = CATEGORIES.map((c) => [c, active.filter((s) => s.category === c)])
    .filter(([, items]) => items.length)
    .map(([c, items]) => [c, items.reduce((n, s) => n + periodCost(s), 0), items])
    .sort((a, b) => (a[0] === 'Autre') - (b[0] === 'Autre') || b[1] - a[1]);

  const by = {
    cost: (a, b) => periodCost(b) - periodCost(a),
    date: (a, b) => (nextCharge(a, now) ?? '9').localeCompare(nextCharge(b, now) ?? '9'),
    name: (a, b) => a.name.localeCompare(b.name, 'fr'),
  };
  const sort = $('sort').value;
  const max = Math.max(...active.map(periodCost), 0.01);
  const rows = (items, order, showCategory) => el('ul', { className: 'subs' }, ...[...items].sort(order).map((s) => row(s, max, showCategory)));
  $('list').replaceChildren(...(sort === 'theme'
    ? perCategory.map(([c, n, items]) => el('section', { className: 'theme' },
      el('h3', {}, el('span', {}, dot(c), c), el('span', { className: 'muted', textContent: `${money(n)} / ${period}` })),
      rows(items, by.cost, false)))
    : [rows(active, by[sort], true)]));
  if (!active.length) $('list').replaceChildren(el('p', { className: 'muted', textContent: 'Rien ici pour l’instant. Touchez + pour ajouter un élément.' }));

  renderChart(perCategory, perYear ? t.yearly : t.monthly);

  $('cancelled-section').hidden = !cancelled.length;
  $('cancelled').replaceChildren(...cancelled.map((s) => row(s, 1)));
}

/* ---------- Ajout et modification ---------- */

const form = $('editor-form');
form.frequency.append(...Object.entries(FREQUENCIES).map(([value, f]) => el('option', { value, textContent: f.label })));
form.space.append(...Object.entries(SPACES).map(([value, textContent]) => el('option', { value, textContent })));
form.category.append(...CATEGORIES.map((c) => el('option', { value: c, textContent: c })));

// Un intitulé qui commence par « Crédit » demande une date de fin.
const wantsEndDate = () => isCredit(form.elements.name.value) || form.category.value === 'Crédits';
const showEndDate = () => { $('end-field').hidden = !wantsEndDate(); };
form.elements.name.addEventListener('input', () => {
  if (isCredit(form.elements.name.value) && form.category.value === 'Autre') form.category.value = 'Crédits';
  showEndDate();
});
form.category.addEventListener('change', showEndDate);

function openEditor(s) {
  editing = s;
  $('editor-title').textContent = s ? s.name : 'Ajouter un élément';
  form.elements.name.value = s?.name ?? '';
  form.amount.value = s ? s.amount.toFixed(2).replace('.', ',') : '';
  form.amount.setCustomValidity('');
  form.frequency.value = s?.frequency ?? 'monthly';
  form.category.value = s?.category ?? 'Autre';
  form.lastDate.value = s?.lastDate ?? '';
  form.space.value = s?.space ?? (view === 'tout' ? 'perso' : view);
  form.endDate.value = s?.endDate ?? '';
  showEndDate();
  $('editor-extra').hidden = !s;
  $('toggle-cancel').textContent = s?.cancelledOn ? 'Réactiver' : 'Marquer comme résilié';
  $('editor').showModal();
}
form.amount.addEventListener('input', () => form.amount.setCustomValidity(''));
form.addEventListener('submit', (e) => {
  if (e.submitter?.value === 'cancel') return;
  const amount = parseAmount(form.amount.value);
  if (!(amount > 0)) {
    e.preventDefault();
    form.amount.setCustomValidity('Indiquez un montant supérieur à zéro, par exemple 9,99.');
    form.amount.reportValidity();
    return;
  }
  const name = form.elements.name.value.trim() || 'Sans nom';
  const values = { name, amount, frequency: form.frequency.value, category: form.category.value, lastDate: form.lastDate.value || null,
    space: form.space.value, endDate: (wantsEndDate() && form.endDate.value) || null };
  if (editing) {
    const manual = amount !== editing.amount ? { previousAmount: null, variable: false } : {};
    save(subs.map((s) => (s.id === editing.id ? { ...s, ...values, ...manual } : s)));
  } else save([...subs, { id: newId(), key: keyFor(name), previousAmount: null, variable: false, cancelledOn: null, ...values }]);
  say('');
});
// Même clé que la détection : un ajout manuel sera reconnu dans un relevé, une fois l'import activé.
const keyFor = (name) => identify({ label: name, text: name })?.key ?? name;
$('toggle-cancel').addEventListener('click', () => {
  save(subs.map((s) => (s.id === editing.id ? { ...s, cancelledOn: s.cancelledOn ? null : today() } : s)));
  $('editor').close();
});
$('remove').addEventListener('click', () => {
  if (!confirm(`Supprimer ${editing.name} ?`)) return;
  save(subs.filter((s) => s.id !== editing.id));
  $('editor').close();
});

/* ---------- Actions ---------- */

const actions = {
  add: () => openEditor(null),
  restore: () => $('backup-file').click(),
  simulate() {
    if (subs.length && !confirm('Remplacer la liste actuelle par les abonnements fictifs de départ ?')) return;
    save(simulatedSubscriptions(today()));
    say('Simulation réinitialisée.');
  },
  async backup() {
    if (!subs.length) { say('Rien à exporter : la liste est vide.'); return; }
    const name = `kiraque-${today()}.json`;
    const file = new File([JSON.stringify({ version: 1, exportedOn: today(), subscriptions: subs }, null, 2)], name, { type: 'application/json' });
    // Sur téléphone, le menu de partage permet de choisir où envoyer le fichier.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        say('Sauvegarde exportée.');
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(file);
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    say(`Sauvegarde téléchargée : ${name}`);
  },
  clear() {
    if (!subs.length || !confirm('Effacer tous les abonnements enregistrés sur cet appareil ?')) return;
    save([]);
    say('Tout a été effacé.');
  },
};
document.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.do]()));
$('views').append(...Object.entries(VIEWS).map(([id, label]) => {
  const button = el('button', { type: 'button' }, el('span', { textContent: label }), el('span'));
  button.dataset.view = id;
  button.addEventListener('click', () => {
    view = id;
    try { localStorage.setItem(VIEW_STORE, id); } catch { /* préférence non retenue, sans gravité */ }
    render();
  });
  return button;
}));
$('periods').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
  period = b.dataset.period;
  try { localStorage.setItem(PERIOD_STORE, period); } catch { /* préférence non retenue, sans gravité */ }
  render();
}));
$('sort').addEventListener('change', () => {
  try { localStorage.setItem(SORT_STORE, $('sort').value); } catch { /* préférence non retenue, sans gravité */ }
  render();
});
$('backup-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const restored = readBackup(await file.text());
    if (subs.length && !confirm(`Remplacer la liste actuelle (${plural(subs.length, 'élément')}) par celle de la sauvegarde (${plural(restored.length, 'élément')}) ?`)) return;
    save(restored);
    say(`Sauvegarde importée : ${plural(restored.length, 'élément')}.`);
    scrollTo({ top: 0 });
  } catch (err) {
    say(err.message, true);
  }
});

try {
  const saved = localStorage.getItem(SORT_STORE);
  const savedView = localStorage.getItem(VIEW_STORE);
  const savedPeriod = localStorage.getItem(PERIOD_STORE);
  if (Object.hasOwn(PERIODS, savedPeriod)) period = savedPeriod;
  if (Object.hasOwn(VIEWS, savedView)) view = savedView;
  if ([...$('sort').options].some((o) => o.value === saved)) $('sort').value = saved;
} catch { /* tri par défaut */ }
render();
$('version').textContent = `Version ${VERSION}`;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
