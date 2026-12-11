import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consoParJour, parMois, total } from '../src/server/calculs.ts';
import { ajouterJours, joursDansMois, partiesLocales } from '../src/server/temps.ts';

const prix = { hp: 0.2, hc: 0.1, abonnementMensuel: 0 };
const prixAbo = { hp: 0.2, hc: 0.1, abonnementMensuel: 18.25 };   // 18,25 × 12 / 365 = 0,60 € par jour
const pleine = 1440;

test('la conso d’un jour va jusqu’au premier index du lendemain', () => {
  const j = consoParJour([
    { jour: '2026-12-10', c0: 1000, c1: 3900, p0: 5000, p1: 9000, nb: pleine },
    { jour: '2026-12-11', c0: 4000, c1: 4500, p0: 9100, p1: 9200, nb: 600 },
  ], prix, { jour: '2026-12-11', minutes: 600 });
  assert.deepEqual(j[0], { jour: '2026-12-10', hc: 3, hp: 4.1, cout: 1.12, abonnement: 0, partiel: false });
  // jour en cours : jusqu'au dernier index ; 600 minutes sur 600 écoulées → complet
  assert.deepEqual(j[1], { jour: '2026-12-11', hc: 0.5, hp: 0.1, cout: 0.07, abonnement: 0, partiel: false });
});

test('un jour suivi d’un trou ne prend pas l’index d’un jour éloigné', () => {
  const j = consoParJour([
    { jour: '2026-12-01', c0: 0, c1: 1000, p0: 0, p1: 2000, nb: pleine },
    { jour: '2026-12-05', c0: 9000, c1: 9000, p0: 9000, p1: 9000, nb: pleine },
  ], prix, { jour: '2026-12-11', minutes: 0 });
  assert.equal(j[0].hc, 1);
  assert.equal(j[0].hp, 2);
});

test('une journée mal couverte est marquée incomplète', () => {
  const [j] = consoParJour([{ jour: '2026-12-10', c0: 0, c1: 0, p0: 0, p1: 0, nb: 700 }],
    prix, { jour: '2026-12-11', minutes: 0 });
  assert.equal(j.partiel, true);
});

test('totaux et regroupement par mois', () => {
  const js = [
    { jour: '2026-11-30', hp: 1, hc: 2, cout: 0.4, abonnement: 0.6, partiel: false },
    { jour: '2026-12-01', hp: 3, hc: 1, cout: 0.7, abonnement: 0.6, partiel: false },
    { jour: '2026-12-02', hp: 1, hc: 1, cout: 0.3, abonnement: 0.6, partiel: true },
  ];
  assert.deepEqual(total(js, prixAbo), { hp: 5, hc: 4, cout: 1.4, abonnement: 1.8 });
  const m = parMois(js, prixAbo);
  assert.equal(m.length, 2);
  assert.deepEqual(m[1], { mois: '2026-12', hp: 4, hc: 2, cout: 1, abonnement: 1.2, jours: 2, partiel: true });
});

test('part d’abonnement par jour : mensuel × 12 / 365', () => {
  const [j] = consoParJour([{ jour: '2026-12-10', c0: 0, c1: 1000, p0: 0, p1: 1000, nb: pleine }],
    prixAbo, { jour: '2026-12-11', minutes: 0 });
  assert.equal(j.abonnement, 0.6);
  assert.equal(j.cout, 0.3);   // l'énergie seule ne change pas
});

test('dates locales en Europe/Paris, changement d’heure compris', () => {
  // 23 h 30 UTC le 10/12 = 0 h 30 à Paris le 11/12
  assert.deepEqual(partiesLocales(Date.UTC(2026, 11, 10, 23, 30), 'Europe/Paris'), { jour: '2026-12-11', heure: 0, minute: 30 });
  // été : UTC+2
  assert.equal(partiesLocales(Date.UTC(2026, 6, 1, 22, 15), 'Europe/Paris').heure, 0);
  assert.equal(ajouterJours('2026-12-31', 1), '2027-01-01');
  assert.equal(ajouterJours('2026-03-01', -1), '2026-02-28');
  assert.equal(joursDansMois('2028-02'), 29);
});

test('énergie par quart d’heure : jusqu’au premier index de l’intervalle suivant', async () => {
  const { energieParIntervalle } = await import('../src/server/calculs.ts');
  const q = 900_000;
  const e = energieParIntervalle([
    { t: 0, c0: 100, c1: 140, p0: 50, p1: 50 },
    { t: q, c0: 150, c1: 160, p0: 50, p1: 80 },
    { t: 3 * q, c0: 300, c1: 310, p0: 90, p1: 90 },   // intervalle 2q manquant
  ], q);
  assert.deepEqual(e, [
    { t: 0, hc: 50, hp: 0 },
    { t: q, hc: 10, hp: 30 },
    { t: 3 * q, hc: 10, hp: 0 },
  ]);
});
