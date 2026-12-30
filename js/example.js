import { parseCsv } from './parse.js?v=12';
import { detectSubscriptions } from './detect.js?v=12';
import { planImport, applyPlan } from './model.js?v=12';

const FAMILY = new Set(['EDF', 'Netflix', 'Amazon Prime', 'Les Paniers Du Coin']);

// Abonnements fictifs, obtenus en passant le relevé fictif dans la vraie détection.
export function simulatedSubscriptions(today) {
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
export function exampleStatement(end) {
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
