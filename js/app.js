import { parseStatement, parseAmount, mergeStatements } from './parse.js';
import { detectSubscriptions, identify, FREQUENCIES, monthlyCost, daysBetween } from './detect.js';
import { nextCharge, totals, planImport, applyPlan, readBackup } from './model.js';
import { CATEGORIES } from './catalog.js';

const STORE = 'abonnements.v1';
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

function load() {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? readBackup(raw) : [];
  } catch {
    return [];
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
function say(text, error = false) {
  $('message').textContent = text;
  $('message').className = error ? 'error' : '';
  $('message').hidden = !text;
}

/* ---------- Affichage ---------- */

function row(s, max) {
  const f = FREQUENCIES[s.frequency];
  const next = s.cancelledOn ? null : nextCharge(s, today());
  const detail = s.cancelledOn ? `Résilié, ${longDate(s.cancelledOn)}` : [s.category, next && `prochain le ${showDate(next)}`].filter(Boolean).join(' · ');
  const share = el('span', { className: 'share' });
  share.style.width = s.cancelledOn ? '0' : `${(monthlyCost(s) / max) * 100}%`;
  const rise = !s.cancelledOn && s.previousAmount && s.previousAmount < s.amount;
  const button = el('button', { type: 'button' },
    el('span', { className: 'name', textContent: s.name }),
    el('span', { className: 'price', textContent: `${s.variable ? '≈ ' : ''}${money(s.amount)} / ${f.unit}` }),
    el('span', { className: 'muted', textContent: detail }),
    el('span', { className: 'muted', textContent: s.frequency === 'monthly' ? '' : `${money(monthlyCost(s))} / mois` }),
    rise ? el('span', { className: 'warn', textContent: `En hausse : ${money(s.previousAmount)} auparavant` }) : null,
    share);
  button.addEventListener('click', () => openEditor(s));
  return el('li', {}, button);
}

function render() {
  const now = today();
  const active = subs.filter((s) => !s.cancelledOn);
  const cancelled = subs.filter((s) => s.cancelledOn);
  $('empty').hidden = subs.length > 0;
  $('content').hidden = subs.length === 0;

  const t = totals(subs);
  $('monthly').replaceChildren(money(t.monthly), el('small', { textContent: ' par mois' }));
  $('yearly').textContent = `soit ${money(t.yearly)} par an pour ${plural(active.length, 'abonnement')}`;

  const soon = active.map((s) => ({ s, date: nextCharge(s, now) }))
    .filter((x) => x.date && daysBetween(now, x.date) <= 30).sort((a, b) => a.date.localeCompare(b.date));
  $('soon-section').hidden = !soon.length;
  $('soon').replaceChildren(...soon.map(({ s, date }) => el('li', {},
    el('time', { dateTime: date, textContent: showDate(date, { weekday: 'short', day: 'numeric', month: 'short' }) }),
    el('strong', { textContent: s.name }), el('span', { textContent: money(s.amount) }))));

  const by = {
    cost: (a, b) => monthlyCost(b) - monthlyCost(a),
    date: (a, b) => (nextCharge(a, now) ?? '9').localeCompare(nextCharge(b, now) ?? '9'),
    name: (a, b) => a.name.localeCompare(b.name, 'fr'),
  }[$('sort').value];
  const max = Math.max(...active.map(monthlyCost), 0.01);
  $('list').replaceChildren(...[...active].sort(by).map((s) => row(s, max)));
  $('list').hidden = !active.length;

  const perCategory = CATEGORIES.map((c) => [c, active.filter((s) => s.category === c).reduce((n, s) => n + monthlyCost(s), 0)])
    .filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  $('categories-section').hidden = perCategory.length < 2;
  $('categories').replaceChildren(...perCategory.map(([c, n]) => {
    const fill = el('span');
    fill.style.width = `${(n / t.monthly) * 100}%`;
    return el('li', {}, el('span', { textContent: c }), el('span', { textContent: `${money(n)} / mois` }), el('div', { className: 'track' }, fill));
  }));

  $('cancelled-section').hidden = !cancelled.length;
  $('cancelled').replaceChildren(...cancelled.map((s) => row(s, 1)));
}

/* ---------- Import ---------- */

async function importFiles(files) {
  say('');
  const lists = [];
  for (const file of files) {
    try {
      lists.push(parseStatement(await file.arrayBuffer()));
    } catch (e) {
      say(`${file.name} : ${e.message}`, true);
      return;
    }
  }
  review(mergeStatements(lists));
}

function reviewNote({ action, candidate: c, match }) {
  const seen = `${plural(c.count, 'paiement')}, dernier le ${longDate(c.lastDate)}`;
  switch (action) {
    case 'price': return [`Déjà suivi. Montant : ${money(match.amount)} → ${money(c.amount)}`, c.amount > match.amount];
    case 'date': return ['Déjà suivi, dernier paiement à mettre à jour', false];
    case 'close': return [`Plus débité depuis le ${longDate(c.lastDate)}. Cocher pour le marquer résilié`, true];
    case 'reopen': return [`Encore débité le ${longDate(c.lastDate)} alors qu’il est marqué résilié. Cocher pour le réactiver`, true];
    default:
      if (c.ended) return [`${seen}. Semble arrêté`, true];
      if (!c.confident) return [`${seen}. À vérifier : trop peu de recul ou montant irrégulier`, true];
      return [seen, false];
  }
}

function review(ops) {
  const plan = planImport(subs, detectSubscriptions(ops));
  const shown = plan.filter((p) => p.action !== 'none');
  const same = plan.length - shown.length;
  const period = `${plural(ops.length, 'opération')} du ${longDate(ops[0].date)} au ${longDate(ops.at(-1).date)}`;
  if (!shown.length) {
    say(same ? `Rien de nouveau : vos abonnements sont déjà à jour (${period}).`
      : `Aucun paiement récurrent trouvé (${period}). Essayez avec un relevé couvrant au moins trois mois.`);
    return;
  }
  $('review-title').textContent = `${plural(shown.length, 'abonnement')} à vérifier`;
  $('review-info').textContent = `${period}. Décochez ce qui n’est pas un abonnement.${same ? ` ${same} déjà à jour.` : ''}`;
  const update = () => { $('review-ok').disabled = !shown.some((p) => p.selected); };
  $('review-list').replaceChildren(...shown.map((p) => {
    const c = p.candidate;
    const [note, warn] = reviewNote(p);
    const box = el('input', { type: 'checkbox', checked: p.selected });
    box.addEventListener('change', () => { p.selected = box.checked; update(); });
    return el('li', {}, el('label', {}, box,
      el('span', { className: 'name', textContent: p.match?.name ?? c.name }),
      el('span', { className: 'price', textContent: `${c.variable ? '≈ ' : ''}${money(c.amount)} / ${FREQUENCIES[c.frequency].unit}` }),
      el('span', { className: warn ? 'warn' : 'muted', textContent: note })));
  }));
  update();
  $('review').returnValue = '';
  $('review').onclose = () => {
    if ($('review').returnValue !== 'ok') return;
    const n = shown.filter((p) => p.selected).length;
    say(`${plural(n, 'abonnement')} enregistré${n > 1 ? 's' : ''}.`);
    save(applyPlan(subs, shown, newId));
  };
  $('review').showModal();
}

/* ---------- Ajout et modification ---------- */

const form = $('editor-form');
form.frequency.append(...Object.entries(FREQUENCIES).map(([value, f]) => el('option', { value, textContent: f.label })));
form.category.append(...CATEGORIES.map((c) => el('option', { value: c, textContent: c })));

function openEditor(s) {
  editing = s;
  $('editor-title').textContent = s ? s.name : 'Ajouter un abonnement';
  form.elements.name.value = s?.name ?? '';
  form.amount.value = s ? s.amount.toFixed(2).replace('.', ',') : '';
  form.amount.setCustomValidity('');
  form.frequency.value = s?.frequency ?? 'monthly';
  form.category.value = s?.category ?? 'Autre';
  form.lastDate.value = s?.lastDate ?? '';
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
  const values = { name, amount, frequency: form.frequency.value, category: form.category.value, lastDate: form.lastDate.value || null };
  if (editing) {
    const manual = amount !== editing.amount ? { previousAmount: null, variable: false } : {};
    save(subs.map((s) => (s.id === editing.id ? { ...s, ...values, ...manual } : s)));
  } else save([...subs, { id: newId(), key: keyFor(name), previousAmount: null, variable: false, cancelledOn: null, ...values }]);
  say('');
});
// Même clé que l'import : un ajout manuel sera reconnu dans un futur relevé.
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
  import: () => $('statement-file').click(),
  restore: () => $('backup-file').click(),
  async example() {
    try {
      const { exampleStatement } = await import('./example.js');
      review(parseStatement(new TextEncoder().encode(exampleStatement(today())).buffer));
    } catch {
      say("L'exemple n'a pas pu être chargé. Vérifiez votre connexion et réessayez.", true);
    }
  },
  backup() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, subscriptions: subs }, null, 2)], { type: 'application/json' }));
    el('a', { href: url, download: `abonnements-${today()}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  },
  clear() {
    if (!subs.length || !confirm('Effacer tous les abonnements enregistrés sur cet appareil ?')) return;
    save([]);
    say('Tout a été effacé.');
  },
};
document.querySelectorAll('[data-do]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.do]()));
$('sort').addEventListener('change', render);
$('statement-file').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  if (files.length) await importFiles(files);
  e.target.value = '';
});
$('backup-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const restored = readBackup(await file.text());
    if (subs.length && !confirm(`Remplacer vos ${plural(subs.length, 'abonnement')} par les ${restored.length} de la sauvegarde ?`)) return;
    save(restored);
    say(`${plural(restored.length, 'abonnement')} restauré${restored.length > 1 ? 's' : ''}.`);
  } catch (err) {
    say(err.message, true);
  }
});

render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
