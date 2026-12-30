import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

// app.js est un fichier unique : on teste sa partie calcul, sans l'interface qui a besoin d'un navigateur.
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const [logic, ui] = read('app.js').split('/* ========== Interface ========== */');
assert.ok(ui);
const names = ['parseAmount', 'parseDate', 'parseCsv', 'parseOfx', 'parseStatement', 'mergeStatements', 'detectSubscriptions', 'nextCharge', 'remaining', 'isCredit', 'isActive', 'totals', 'planImport', 'applyPlan', 'readBackup', 'CATEGORIES', 'THEME_ORDER', 'exampleStatement', 'simulatedSubscriptions'];
const { parseAmount, parseDate, parseCsv, parseOfx, parseStatement, mergeStatements, detectSubscriptions, nextCharge, remaining, isCredit, isActive, totals, planImport, applyPlan, readBackup, CATEGORIES, THEME_ORDER, exampleStatement, simulatedSubscriptions } = new Function(`'use strict';${logic};return { ${names} };`)();

const op = (date, label, amount) => ({ date, label, text: label, amount });
const monthly = (label, amounts, day = '05') => amounts.map((a, i) => op(`2026-${String(i + 1).padStart(2, '0')}-${day}`, label, -a));
const bytes = (s) => new TextEncoder().encode(s).buffer;

test('montants et dates', () => {
  assert.equal(parseAmount('-1 234,56 €'), -1234.56);
  assert.equal(parseAmount('1.234,56'), 1234.56);
  assert.equal(parseAmount('1,234.50'), 1234.5);
  assert.equal(parseAmount('\u221212,9'), -12.9);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseDate('31/01/2026'), '2026-01-31');
  assert.equal(parseDate('05/02/26'), '2026-02-05');
  assert.equal(parseDate('31/02/2026'), null);
});

test('CSV : préambule, débit/crédit, guillemets multilignes', () => {
  const ops = parseCsv('Compte n° 123;;;\nSolde;100,00;;\nDate;Libellé;Débit euros;Crédit euros;\n05/01/2026;"PRLV SEPA\nNETFLIX; FR";13,49;;\n06/01/2026;VIR SALAIRE;;2 000,00;\n');
  assert.deepEqual(ops.map((o) => [o.date, o.amount]), [['2026-01-05', -13.49], ['2026-01-06', 2000]]);
});

test('CSV anglais à virgules, façon Revolut', () => {
  const ops = parseCsv('Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\nCARD_PAYMENT,Current,2026-01-04 10:00:00,2026-01-05 03:00:00,Spotify,-12.14,0.00,EUR,COMPLETED,100.00');
  assert.deepEqual([ops[0].date, ops[0].label, ops[0].amount], ['2026-01-05', 'Spotify', -12.14]);
});

test('CSV façon Banque Populaire / Caisse d’Épargne', () => {
  const ops = parseCsv('Date de comptabilisation;Libelle simplifie;Libelle operation;Reference;Informations complementaires;Type operation;Categorie;Sous categorie;Debit;Credit;Date operation;Date de valeur;Pointage operation\n06/01/2026;NETFLIX;NETFLIX.COM 0501;X1;;Carte bancaire;Loisirs;Video;-13,49;;05/01/2026;06/01/2026;0');
  assert.equal(ops[0].amount, -13.49);
  assert.equal(ops[0].label, 'NETFLIX');
});

test('CSV sans titres et encodage Windows', () => {
  const ops = parseStatement(Uint8Array.from('05/01/2026;Prélèvement Mutuelle;-20,00\n05/02/2026;Prélèvement Mutuelle;-20,00', (c) => c.charCodeAt(0)).buffer);
  assert.equal(ops.length, 2);
  assert.equal(ops[0].label, 'Prélèvement Mutuelle');
});

test('OFX', () => {
  const ops = parseOfx('<STMTTRN><TRNTYPE>DEBIT\n<DTPOSTED>20260105\n<TRNAMT>-9,99\n<NAME>A&amp;B\n</STMTTRN>');
  assert.deepEqual([ops[0].date, ops[0].amount, ops[0].label], ['2026-01-05', -9.99, 'A&B']);
});

test('fichiers non pris en charge', () => {
  assert.throws(() => parseStatement(bytes('%PDF-1.7')), /PDF/);
  assert.throws(() => parseStatement(bytes('bonjour')), /Aucune opération/);
});

test('relevés qui se chevauchent', () => {
  const a = monthly('NETFLIX', [10, 10, 10]);
  assert.equal(mergeStatements([a, a.slice(1)]).length, 3);
  assert.equal(mergeStatements([[a[0], a[0]], [a[0]]]).length, 2);
});

test('hausse de prix suivie comme un seul abonnement', () => {
  const [s, ...rest] = detectSubscriptions(monthly('CARTE 05/01 NETFLIX.COM', [13.49, 13.49, 13.49, 14.99, 14.99]));
  assert.equal(rest.length, 0);
  assert.deepEqual([s.name, s.frequency, s.amount, s.previousAmount, s.confident], ['Netflix', 'monthly', 14.99, 13.49, true]);
});

test('deux abonnements chez le même marchand', () => {
  const found = detectSubscriptions([...monthly('APPLE.COM/BILL', [2.99, 2.99, 2.99]), ...monthly('APPLE.COM/BILL', [9.99, 9.99, 9.99], '20')]);
  assert.deepEqual(found.map((s) => s.amount), [9.99, 2.99]);
});

test('marchand inconnu régulier, références variables', () => {
  const ops = monthly('X', [15, 15, 15]).map((o, i) => ({ ...o, label: `PRLV SEPA CLUB ECHECS REF98${i}`, text: '' }));
  const [s] = detectSubscriptions(ops);
  assert.deepEqual([s.name, s.confident], ['Club Echecs', true]);
});

test('courses, virements et loyer ignorés', () => {
  assert.deepEqual(detectSubscriptions([
    ...monthly('VIR SEPA LOYER', [700, 700, 700]),
    op('2026-01-02', 'CARTE CARREFOUR', -50), op('2026-01-05', 'CARTE CARREFOUR', -12), op('2026-01-19', 'CARTE CARREFOUR', -80), op('2026-01-23', 'CARTE CARREFOUR', -33),
  ]), []);
});

test('annuel et abonnement arrêté', () => {
  const found = detectSubscriptions([op('2025-01-20', 'AMAZON PRIME FR', -69.9), op('2026-01-20', 'AMAZON PRIME FR', -69.9),
    op('2025-02-01', 'DEEZER', -11.99), op('2025-03-01', 'DEEZER', -11.99)]);
  assert.equal(found.find((s) => s.name === 'Amazon Prime').frequency, 'yearly');
  assert.equal(found.find((s) => s.name === 'Deezer').ended, true);
});

test('prochaine échéance en fin de mois', () => {
  assert.equal(nextCharge({ lastDate: '2026-01-31', frequency: 'monthly' }, '2026-02-10'), '2026-02-28');
  assert.equal(nextCharge({ lastDate: '2026-01-31', frequency: 'monthly' }, '2026-03-01'), '2026-03-31');
  assert.equal(nextCharge({ lastDate: '2024-02-29', frequency: 'yearly' }, '2025-01-01'), '2025-02-28');
});

test('réimport : pas de doublon, mise à jour du prix, relevé ancien ignoré', () => {
  let n = 0;
  const run = (subs, ops) => { const plan = planImport(subs, detectSubscriptions(ops)); return [plan, applyPlan(subs, plan, () => `id${n++}`)]; };
  const old = monthly('NETFLIX', [13.49, 13.49, 13.49]);
  const [, first] = run([], old);
  assert.equal(run(first, old)[0][0].action, 'none');
  const [plan, second] = run(first, monthly('NETFLIX', [13.49, 13.49, 13.49, 14.99]));
  assert.equal(plan[0].action, 'price');
  assert.deepEqual([second.length, second[0].amount, second[0].previousAmount], [1, 14.99, 13.49]);
  assert.equal(run(second, old)[0][0].action, 'none');
  const closed = [{ ...second[0], cancelledOn: '2026-03-15' }];
  assert.equal(totals(closed, '2026-05-01').yearly, 0);
  assert.equal(run(closed, monthly('NETFLIX', [14.99, 14.99, 14.99, 14.99]))[0][0].action, 'reopen');
});

test('sauvegarde validée', () => {
  assert.throws(() => readBackup('{}'), /sauvegarde/);
  assert.throws(() => readBackup('{"subscriptions":[{"name":"A","amount":"x","frequency":"monthly"}]}'), /incomplet/);
});

test('exemple', () => {
  for (const day of ['2026-12-30', '2026-03-01', '2026-07-06']) {
    const found = detectSubscriptions(parseStatement(bytes(exampleStatement(day))));
    assert.deepEqual(found.map((s) => s.name).sort(), ['Amazon Prime', 'Apple', 'Basic-Fit', 'Deezer', 'EDF', 'Free Mobile', 'Les Paniers Du Coin', 'Netflix', 'Spotify'].sort(), day);
  }
});

test('simulation de départ', () => {
  const subs = simulatedSubscriptions('2026-12-30');
  assert.equal(subs.length, 10);
  assert.deepEqual(new Set(subs.map((s) => s.space)), new Set(['perso', 'famille']));
  assert.deepEqual(subs.filter((s) => s.cancelledOn).map((s) => s.name), ['Deezer']);
  assert.deepEqual(readBackup(JSON.stringify({ subscriptions: subs })), subs);
});

test('crédits : intitulé, échéances restantes, fin', () => {
  assert.deepEqual(['Crédit auto', 'credit maison', 'CRÉDITS', 'Mon crédit', 'Créditeur'].map(isCredit), [true, true, true, false, false]);
  const c = { frequency: 'monthly', amount: 100.1, lastDate: null, cancelledOn: null, endDate: '2027-03-31' };
  assert.equal(nextCharge(c, '2026-12-30'), '2026-12-31');
  assert.deepEqual(remaining(c, '2026-12-30'), { count: 4, amount: 400.4 });
  assert.deepEqual(remaining({ ...c, lastDate: '2026-12-05' }, '2026-12-30'), { count: 3, amount: 300.3 });
  assert.equal(remaining(c, '2027-03-31').count, 1);
  assert.equal(isActive(c, '2027-04-01'), false);
  assert.equal(totals([c], '2027-04-01').yearly, 0);
  assert.equal(nextCharge({ ...c, lastDate: '2027-03-31' }, '2027-03-31'), null);
});

test('ancienne sauvegarde sans partie ni échéance', () => {
  const [s] = readBackup('{"subscriptions":[{"name":"A","amount":1,"frequency":"monthly"}]}');
  assert.deepEqual([s.space, s.endDate], ['perso', null]);
});

test('même version partout, sinon le cache mélange les fichiers', () => {
  const version = ui.match(/VERSION = (\d+)/)[1];
  assert.deepEqual([...read('index.html').matchAll(/\?v=(\d+)/g)].map((m) => m[1]), Array(5).fill(version));
});

test('une couleur distincte par thème, en clair et en sombre', () => {
  assert.deepEqual([...THEME_ORDER].sort(), [...CATEGORIES].sort());
  const css = read('style.css');
  const colors = [...css.matchAll(/--s\d+: (#\w{6})/g)].map((m) => m[1]);
  const n = CATEGORIES.length;
  assert.equal(colors.length, n * 2);
  assert.equal(new Set(colors.slice(0, n)).size, n);
  assert.equal(new Set(colors.slice(n)).size, n);
});
