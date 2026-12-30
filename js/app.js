import { parseAmount } from './parse.js?v=12';
import { identify, FREQUENCIES, monthlyCost, daysBetween } from './detect.js?v=12';
import { nextCharge, totals, remaining, isCredit, isActive, readBackup } from './model.js?v=12';
import { CATEGORIES, SPACES, THEME_ORDER } from './catalog.js?v=12';
import { simulatedSubscriptions } from './example.js?v=12';

// Clé distincte : les données fictives ne se mêleront pas aux vraies plus tard.
// À augmenter à chaque mise en ligne, avec tous les « ?v= » de index.html et des imports (vérifié par les tests).
const VERSION = 12;
const STORE = 'abonnements.simulation.v1';
const SORT_STORE = 'abonnements.tri';
const VIEW_STORE = 'abonnements.partie';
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
  share.style.width = !active ? '0' : `${(monthlyCost(s) / max) * 100}%`;
  const rise = active && s.previousAmount && s.previousAmount < s.amount;
  const button = el('button', { type: 'button' },
    el('span', { className: 'name', textContent: s.name }),
    el('span', { className: 'price', textContent: `${s.variable ? '≈ ' : ''}${money(s.amount)} / ${f.unit}` }),
    el('span', { className: 'muted', textContent: detail }),
    el('span', { className: 'muted', textContent: s.frequency === 'monthly' ? '' : `${money(monthlyCost(s))} / mois` }),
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
    title.textContent = `${c} : ${money(n)} / mois`;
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

  const [name, cost, items] = selected ?? ['Total', total, []];
  $('half-text').replaceChildren(
    el('span', { textContent: name }),
    el('strong', { textContent: money(cost) }),
    el('span', { className: 'muted', textContent: selected ? `par mois · ${percent(cost)}` : 'par mois' }));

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
  $('theme-items').replaceChildren(...[...items].sort((a, b) => monthlyCost(b) - monthlyCost(a)).map((s) => el('li', {},
    el('span', { textContent: s.name }), el('span', { textContent: `${money(monthlyCost(s))} / mois` }))));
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

  $('views').querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.view === view);
    b.lastChild.textContent = money(totals(subs.filter((s) => inView(s, b.dataset.view)), now).monthly);
  });
  const t = totals(visible, now);
  $('monthly').replaceChildren(money(t.monthly), el('small', { textContent: ' par mois' }));
  $('yearly').textContent = `soit ${money(t.yearly)} par an pour ${plural(active.length, 'élément')}`;

  const soon = active.map((s) => ({ s, date: nextCharge(s, now) }))
    .filter((x) => x.date && daysBetween(now, x.date) <= 30).sort((a, b) => a.date.localeCompare(b.date));
  $('soon-section').hidden = !soon.length;
  $('soon').replaceChildren(...soon.map(({ s, date }) => el('li', {},
    el('time', { dateTime: date, textContent: showDate(date, { weekday: 'short', day: 'numeric', month: 'short' }) }),
    el('strong', { textContent: s.name }), el('span', { textContent: money(s.amount) }))));

  const perCategory = CATEGORIES.map((c) => [c, active.filter((s) => s.category === c)])
    .filter(([, items]) => items.length)
    .map(([c, items]) => [c, items.reduce((n, s) => n + monthlyCost(s), 0), items])
    .sort((a, b) => (a[0] === 'Autre') - (b[0] === 'Autre') || b[1] - a[1]);

  const by = {
    cost: (a, b) => monthlyCost(b) - monthlyCost(a),
    date: (a, b) => (nextCharge(a, now) ?? '9').localeCompare(nextCharge(b, now) ?? '9'),
    name: (a, b) => a.name.localeCompare(b.name, 'fr'),
  };
  const sort = $('sort').value;
  const max = Math.max(...active.map(monthlyCost), 0.01);
  const rows = (items, order, showCategory) => el('ul', { className: 'subs' }, ...[...items].sort(order).map((s) => row(s, max, showCategory)));
  $('list').replaceChildren(...(sort === 'theme'
    ? perCategory.map(([c, n, items]) => el('section', { className: 'theme' },
      el('h3', {}, el('span', {}, dot(c), c), el('span', { className: 'muted', textContent: `${money(n)} / mois` })),
      rows(items, by.cost, false)))
    : [rows(active, by[sort], true)]));
  if (!active.length) $('list').replaceChildren(el('p', { className: 'muted', textContent: 'Rien ici pour l’instant. Touchez + pour ajouter un élément.' }));

  renderChart(perCategory, t.monthly);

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
    const name = `abonnements-${today()}.json`;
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
  if (Object.hasOwn(VIEWS, savedView)) view = savedView;
  if ([...$('sort').options].some((o) => o.value === saved)) $('sort').value = saved;
} catch { /* tri par défaut */ }
render();
$('version').textContent = `Version ${VERSION}`;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
