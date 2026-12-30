import { yearlyCost, FREQUENCIES } from './detect.js?v=11';
import { normalize } from './parse.js?v=11';
import { CATEGORIES, SPACES } from './catalog.js?v=11';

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

export const isCredit = (name) => /^CREDITS?\b/.test(normalize(name));
export const isActive = (sub, today) => !sub.cancelledOn && !(sub.endDate && sub.endDate < today);

// Première échéance à partir d'aujourd'hui, strictement après le dernier paiement.
export function nextCharge(sub, today) {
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
export function remaining(sub, today) {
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

export function totals(subs, today) {
  const yearly = subs.filter((s) => isActive(s, today)).reduce((n, s) => n + yearlyCost(s), 0);
  return { yearly, monthly: yearly / 12 };
}

// Compare les abonnements détectés à ceux déjà suivis et propose une action pour chacun.
export function planImport(subs, candidates) {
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

export function applyPlan(subs, plan, newId) {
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
export function readBackup(text) {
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
