import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NouvelleSignature } from '../src/commun/api.ts';
import { evenementsApprentissage, lireFiche, lireSignature } from '../src/server/appareils.ts';
import { Base } from '../src/server/base.ts';

const T0 = 1_797_000_000_000, S = 5_000, MIN = 60_000;
const signature: NouvelleSignature = { debut: T0, fin: T0 + 2 * MIN, puissance: 2150, duree: 2 * MIN, cycles: 1, energie: 72, source: 'apprentissage' };

test('fiche : nom nettoyé, catégorie et plaque vérifiées', () => {
  assert.deepEqual(lireFiche({ nom: '  Bouilloire   cuisine ', categorie: 'cuisine' }),
    { nom: 'Bouilloire cuisine', categorie: 'cuisine', plaque: null });
  assert.deepEqual(lireFiche({ nom: 'Four', categorie: 'cuisine', plaque: 3000 }), { nom: 'Four', categorie: 'cuisine', plaque: 3000 });
  assert.equal(typeof lireFiche({ nom: ' ', categorie: 'cuisine' }), 'string');
  assert.equal(typeof lireFiche({ nom: 'x'.repeat(41), categorie: 'cuisine' }), 'string');
  assert.equal(typeof lireFiche({ nom: 'Four', categorie: 'garage' }), 'string');
  assert.equal(typeof lireFiche({ nom: 'Four', categorie: 'cuisine', plaque: 2.5 }), 'string');
  assert.equal(typeof lireFiche([]), 'string');
});

test('signature : valeurs vérifiées', () => {
  assert.deepEqual(lireSignature(signature), signature);
  assert.equal(typeof lireSignature({ ...signature, fin: T0 - 1 }), 'string');
  assert.equal(typeof lireSignature({ ...signature, puissance: 0 }), 'string');
  assert.equal(typeof lireSignature({ ...signature, duree: 3 * MIN }), 'string');
  assert.equal(typeof lireSignature({ ...signature, source: 'autre' }), 'string');
  assert.equal(typeof lireSignature({ ...signature, debut: '2026' }), 'string');
});

test('base : créer, nom unique, signatures, médianes, suppression en cascade', () => {
  const base = new Base(':memory:', 'Europe/Paris');
  const id = base.creerAppareil({ nom: 'Bouilloire', categorie: 'cuisine', plaque: 2200 })!;
  assert.ok(id > 0);
  assert.equal(base.creerAppareil({ nom: 'BOUILLOIRE', categorie: 'autre', plaque: null }), null);

  base.ajouterSignature(id, { ...signature, puissance: 2100 });
  base.ajouterSignature(id, { ...signature, debut: T0 + 10 * MIN, fin: T0 + 13 * MIN, duree: 3 * MIN, puissance: 2200 });
  base.ajouterSignature(id, { ...signature, debut: T0 + 20 * MIN, fin: T0 + 22 * MIN, puissance: 2150 });
  const a = base.appareil(id)!;
  assert.equal(a.signatures.length, 3);
  assert.equal(a.signatures[0].debut, T0 + 20 * MIN);   // la plus récente d'abord
  assert.equal(a.puissance, 2150);
  assert.equal(a.duree, 2 * MIN);

  const autre = base.creerAppareil({ nom: 'Four', categorie: 'cuisine', plaque: null })!;
  assert.equal(base.modifierAppareil(autre, { nom: 'bouilloire', categorie: 'cuisine', plaque: null }), null);
  assert.equal(base.modifierAppareil(autre, { nom: 'Four à pain', categorie: 'cuisine', plaque: 1500 }), true);
  assert.equal(base.modifierAppareil(999, { nom: 'X', categorie: 'autre', plaque: null }), false);

  assert.equal(base.supprimerSignature(a.signatures[0].id), true);
  assert.equal(base.appareil(id)!.signatures.length, 2);
  assert.equal(base.supprimerAppareil(id), true);
  const reste = base.db.prepare('SELECT COUNT(*) AS n FROM signatures').get()!;
  assert.equal(Number(reste.n), 0);
  assert.deepEqual(base.appareils().map(x => x.nom), ['Four à pain']);
  base.fermer();
});

test('apprentissage : repère la marche apparue après le début, même en cours', () => {
  const pts = [];
  const de = T0 + 2 * MIN;
  for (let t = T0; t < T0 + 5 * MIN; t += S) {
    const allume = t >= de + 30_000;
    pts.push({ ts: t, papp: 300 + (allume ? 1800 : 0) + (t % 3) * 5 });
  }
  const maintenant = T0 + 5 * MIN;
  const evs = evenementsApprentissage(pts, de, maintenant);
  assert.equal(evs.length, 1);
  assert.ok(evs[0].enCours);
  assert.ok(Math.abs(evs[0].puissance - 1800) <= 20);

  // Un appareil allumé avant le début n'est pas proposé
  assert.equal(evenementsApprentissage(pts, de + 2 * MIN, maintenant).length, 0);
});

test('apprentissage : un usage juste avant le début n’absorbe pas le nouveau', () => {
  const de = T0 + 3 * MIN;
  const pts = [];
  for (let t = T0; t < T0 + 6 * MIN; t += S) {
    const avant = t >= T0 + MIN && t < T0 + 2 * MIN;         // bouilloire 2 min avant le début
    const apres = t >= de + 30_000 && t < de + 90_000;       // puis pendant l'apprentissage
    pts.push({ ts: t, papp: 300 + (avant || apres ? 2100 : 0) });
  }
  const evs = evenementsApprentissage(pts, de, T0 + 6 * MIN);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].debut, de + 30_000);
  assert.equal(evs[0].enCours, false);
  assert.equal(evs[0].cycles, 1);
});
