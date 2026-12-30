import { normalize, groupBy } from './parse.js?v=12';
import { CATALOG } from './catalog.js?v=12';

const DAY = 86400000;
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export const FREQUENCIES = {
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

export function identify(op) {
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

export function detectSubscriptions(ops) {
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

export const yearlyCost = (s) => s.amount * FREQUENCIES[s.frequency].perYear;
export const monthlyCost = (s) => yearlyCost(s) / 12;
