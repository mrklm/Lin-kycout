import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAMILLES, type Appareil, type Evenement, type Journal } from '../src/commun/api.ts';
import { construireRepartition } from '../src/server/repartition.ts';

const T0 = 1_797_000_000_000, MIN = 60_000;
const appareil = (id: number, nom: string, categorie: Appareil['categorie'], couleur: string | null): Appareil =>
  ({ id, nom, categorie, couleur, plaque: null, cree: T0, signatures: [], puissance: null, duree: null });
const ev = (debut: number, puissance: number, energie: number, appareil?: number): Evenement => ({
  debut, fin: debut + MIN, puissance, duree: MIN, cycles: 1, energie, enCours: false,
  ...(appareil ? { etiquette: { appareil, nom: '', couleur: null, signature: 1 } } : {}),
});
const jour = (j: string, evenements: Evenement[], consoJour: number | null): Journal =>
  ({ jour: j, debut: T0, fin: T0 + 86_400_000, seuil: 80, nbMesures: 100, consoJour, evenements });

const appareils = [appareil(1, 'Bouilloire', 'eau-chaude', '#4C99F8'), appareil(2, 'Chauffe-eau', 'eau-chaude', null), appareil(3, 'Four', 'cuisine', '#EA6B60')];

test('répartition d’un jour : catégories, appareils, utilisations, non attribués et reste', () => {
  const r = construireRepartition([jour('2026-12-12', [
    ev(T0, 2000, 150, 1), ev(T0 + 60 * MIN, 2000, 100, 1), ev(T0 + 120 * MIN, 1800, 2500, 2),
    ev(T0 + 180 * MIN, 2500, 800, 3), ev(T0 + 200 * MIN, 150, 40), ev(T0 + 210 * MIN, 1200, 300),
  ], 5.0)], appareils);
  assert.equal(r.mesure, 5000);
  assert.equal(r.racine.energie, 5000);
  assert.deepEqual(r.racine.enfants.map(n => [n.nom, n.energie]),
    [['Eau chaude', 2750], ['Cuisine', 800], ['Non attribués', 340], ['Talon et petits appareils', 1110]]);
  const eau = r.racine.enfants[0];
  assert.equal(eau.couleur, FAMILLES.bleu.couleurs[1]);
  assert.deepEqual(eau.enfants.map(n => [n.nom, n.energie, n.couleur]), [['Chauffe-eau', 2500, null], ['Bouilloire', 250, '#4C99F8']]);
  assert.deepEqual(eau.enfants[1].enfants.map(n => [n.type, n.debut, n.energie]), [['utilisation', T0, 150], ['utilisation', T0 + 60 * MIN, 100]]);
  assert.deepEqual(r.racine.enfants[2].enfants.map(n => n.nom), ['1 000 à 2 000 VA', 'Moins de 300 VA']);
});

test('répartition de plusieurs jours : un niveau par jour, pas de reste si les estimations dépassent la mesure', () => {
  const r = construireRepartition([
    jour('2026-12-11', [ev(T0, 2000, 150, 1)], 0.1),
    jour('2026-12-12', [ev(T0, 2000, 100, 1)], null),
  ], appareils);
  assert.equal(r.jours, 2);
  assert.equal(r.de, '2026-12-11');
  assert.equal(r.mesure, 100);
  assert.equal(r.racine.energie, 250);
  assert.equal(r.racine.enfants.some(n => n.type === 'reste'), false);
  const b = r.racine.enfants[0].enfants[0];
  assert.deepEqual(b.enfants.map(n => [n.type, n.jour, n.energie]), [['jour', '2026-12-11', 150], ['jour', '2026-12-12', 100]]);
});

test('répartition vide : seulement le reste mesuré', () => {
  const r = construireRepartition([jour('2026-12-12', [], 3.2)], appareils);
  assert.deepEqual(r.racine.enfants.map(n => [n.type, n.energie]), [['reste', 3200]]);
});
