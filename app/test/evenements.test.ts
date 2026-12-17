import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyser, apparier, detecterMarches, OPTIONS_DETECTION, regrouper } from '../src/server/evenements.ts';
import { debutJour } from '../src/server/temps.ts';

const S = 5_000, MIN = 60_000;

/** Fabrique une série de mesures toutes les 5 s à partir d'une fonction temps → VA. */
function serie(duree: number, puissance: (t: number) => number, t0 = 0) {
  const pts = [];
  for (let t = 0; t < duree; t += S) pts.push({ ts: t0 + t, papp: Math.round(puissance(t)) });
  return pts;
}

// Bruit déterministe de ±20 VA (la TIC varie légèrement en permanence)
const bruit = (t: number) => Math.round(Math.sin(t / 7_000) * 20);

test('une bouilloire : une marche montante puis descendante, durée et énergie', () => {
  const pts = serie(20 * MIN, t => 300 + bruit(t) + (t >= 5 * MIN && t < 8 * MIN ? 2000 : 0));
  const e = analyser(pts, 0, 20 * MIN, false);
  assert.equal(e.length, 1);
  assert.ok(Math.abs(e[0].puissance - 2000) <= 40, `puissance ${e[0].puissance}`);
  assert.equal(e[0].debut, 5 * MIN);
  assert.equal(e[0].fin, 8 * MIN);
  assert.equal(e[0].cycles, 1);
  assert.ok(Math.abs(e[0].energie - 100) <= 3, `énergie ${e[0].energie}`);   // 2 kW × 3 min = 100 Wh
});

test('un pic isolé (démarrage de moteur) est ignoré', () => {
  const pts = serie(10 * MIN, t => 300 + (t === 3 * MIN ? 1500 : 0));
  assert.equal(detecterMarches(pts, OPTIONS_DETECTION).marches.length, 0);
});

test('un radiateur à thermostat : les cycles sont regroupés en une série', () => {
  // 3 cycles de 10 min à 2 000 VA, séparés de 5 min
  const allume = (t: number) => [0, 1, 2].some(k => t >= (10 + k * 15) * MIN && t < (20 + k * 15) * MIN);
  const pts = serie(80 * MIN, t => 250 + bruit(t) + (allume(t) ? 2000 : 0));
  const e = analyser(pts, 0, 80 * MIN, false);
  assert.equal(e.length, 1);
  assert.equal(e[0].cycles, 3);
  assert.equal(e[0].duree, 30 * MIN);
  assert.equal(e[0].debut, 10 * MIN);
  assert.equal(e[0].fin, 50 * MIN);
});

test('deux appareils qui se chevauchent sont séparés par leur hauteur', () => {
  // réfrigérateur 120 VA de 10 à 30 min ; four 1 500 VA de 15 à 25 min
  const pts = serie(40 * MIN, t => 300
    + (t >= 10 * MIN && t < 30 * MIN ? 120 : 0)
    + (t >= 15 * MIN && t < 25 * MIN ? 1500 : 0));
  const e = analyser(pts, 0, 40 * MIN, false);
  assert.equal(e.length, 2);
  const [frigo, four] = e;
  assert.ok(Math.abs(frigo.puissance - 120) <= 20);
  assert.equal(frigo.duree, 20 * MIN);
  assert.ok(Math.abs(four.puissance - 1500) <= 30);
  assert.equal(four.duree, 10 * MIN);
});

test('appareil encore allumé : signalé « en cours » seulement en direct', () => {
  const pts = serie(10 * MIN, t => 300 + (t >= 4 * MIN ? 800 : 0));
  assert.equal(analyser(pts, 0, 10 * MIN, false).length, 0);
  const [e] = analyser(pts, 0, 10 * MIN, true);
  assert.equal(e.enCours, true);
  assert.equal(e.debut, 4 * MIN);
});

test('une coupure des mesures oublie les allumages ouverts', () => {
  const avant = serie(5 * MIN, t => 300 + (t >= 2 * MIN ? 1000 : 0));
  const apres = serie(5 * MIN, () => 300, 30 * MIN);   // 25 min sans mesure, l'appareil s'est éteint entre-temps
  const { marches, coupures } = detecterMarches([...avant, ...apres], OPTIONS_DETECTION);
  assert.equal(coupures.length, 1);
  assert.equal(apparier(marches, coupures, 35 * MIN, true, OPTIONS_DETECTION).length, 0);
});

test('seuls les événements qui commencent dans la journée sont gardés', () => {
  const pts = serie(60 * MIN, t => 300 + (t >= 5 * MIN && t < 10 * MIN ? 1000 : 0) + (t >= 40 * MIN && t < 45 * MIN ? 1000 : 0));
  const e = analyser(pts, 20 * MIN, 60 * MIN, false);
  assert.equal(e.length, 1);
  assert.equal(e[0].debut, 40 * MIN);
});

test('regroupement : des puissances différentes restent séparées', () => {
  const ev = (debut: number, puissance: number) =>
    ({ debut, fin: debut + MIN, puissance, duree: MIN, cycles: 1, energie: puissance / 60, enCours: false });
  assert.equal(regrouper([ev(0, 2000), ev(5 * MIN, 120), ev(10 * MIN, 2000)], OPTIONS_DETECTION).length, 2);
});

test('minuit local à Paris, hiver et été', () => {
  assert.equal(debutJour('2026-12-11', 'Europe/Paris'), Date.UTC(2026, 11, 10, 23, 0));
  assert.equal(debutJour('2026-07-01', 'Europe/Paris'), Date.UTC(2026, 5, 30, 22, 0));
  assert.equal(debutJour('2026-03-29', 'Europe/Paris'), Date.UTC(2026, 2, 28, 23, 0));  // jour du passage à l'heure d'été
});

test('cas réel : impulsion de 10 s (2 280 puis 1 920 VA) et pic de démarrage avant un palier', () => {
  // Relevé du 11/12/2026, une mesure toutes les 5 s
  const valeurs = [330, 330, 330, 330, 2280, 1920, 330, 330, 330, 330,      // impulsion de 10 s
    350, 350, 2300, 1610, 1610, 1580, 1600, 1610, 1590, 1580, 1600, 1600, 350, 340, 340]; // pic puis palier ~1 600 VA
  const pts = valeurs.map((papp, k) => ({ ts: k * S, papp }));
  const e = analyser(pts, 0, valeurs.length * S, false);
  assert.equal(e.length, 2, JSON.stringify(e));
  assert.ok(Math.abs(e[0].puissance - 1800) <= 150, `impulsion ${e[0].puissance}`);
  assert.equal(e[0].duree, 10_000);
  assert.ok(Math.abs(e[1].puissance - 1260) <= 40, `palier ${e[1].puissance}`);
  assert.equal(e[1].debut, 13 * S);
});

test('deux appareils allumés dans les mêmes 5 s puis éteints séparément : pas d\'appareil fantôme', () => {
  // Cas réel du 17/12 : fer à repasser (1 900 VA) et un autre appareil (1 850 VA) allumés
  // ensemble, puis éteints l'un après l'autre. L'allumage groupé (3 750 VA) ne doit pas rester
  // « en cours » des heures avec une énergie supérieure à toute la journée.
  const pts = serie(60 * MIN, t => 300 + bruit(t)
    + (t >= 10 * MIN && t < 12 * MIN ? 1900 : 0)
    + (t >= 10 * MIN && t < 25 * MIN ? 1850 : 0));
  const e = analyser(pts, 0, 60 * MIN, true);
  assert.equal(e.filter(x => x.enCours).length, 0, JSON.stringify(e));
  const total = e.reduce((s, x) => s + x.energie, 0);
  const reel = 1900 * 2 / 60 + 1850 * 15 / 60;   // ≈ 526 Wh
  assert.ok(Math.abs(total - reel) <= 30, `énergie ${total} au lieu de ${reel}`);
  assert.ok(e.some(x => Math.abs(x.puissance - 1850) <= 80 && x.fin === 25 * MIN), JSON.stringify(e));
});

test('en direct, les appareils « en cours » ne dépassent jamais la puissance mesurée', () => {
  // Allumage groupé de 3 700 VA, puis la puissance redescend à 400 VA par petites marches
  // qui ne ressemblent à rien : il ne doit rien rester d'ouvert.
  const pts = serie(60 * MIN, t => 300 + bruit(t)
    + (t >= 10 * MIN && t < 20 * MIN ? 3700 : t >= 20 * MIN && t < 30 * MIN ? 2500 : t >= 30 * MIN && t < 40 * MIN ? 1200 : 0));
  const enCours = analyser(pts, 0, 60 * MIN, true).filter(x => x.enCours);
  assert.equal(enCours.length, 0, JSON.stringify(enCours));
});
