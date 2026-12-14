import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Logement } from '../src/commun/api.ts';
import { Base } from '../src/server/base.ts';
import { fusionnerLogement, lireLogement } from '../src/server/logement.ts';

const defauts: Logement = { nom: '', heuresCreuses: true, prix: { hp: 0.2142, hc: 0.1589, abonnementMensuel: 19.88 }, seuils: { attention: 4500, alerte: 7000 } };

test('logement : nom nettoyé, prix et seuils vérifiés', () => {
  assert.deepEqual(lireLogement({ ...defauts, nom: '  Ma   maison ' }), { ...defauts, nom: 'Ma maison' });
  assert.equal(typeof lireLogement({ ...defauts, nom: 'x'.repeat(41) }), 'string');
  assert.equal(typeof lireLogement({ ...defauts, prix: { ...defauts.prix, hp: -1 } }), 'string');
  assert.equal(typeof lireLogement({ ...defauts, prix: { ...defauts.prix, hc: '0,15' } }), 'string');
  assert.equal(typeof lireLogement({ ...defauts, prix: { ...defauts.prix, abonnementMensuel: 5000 } }), 'string');
  assert.equal(typeof lireLogement({ ...defauts, seuils: { attention: 8000, alerte: 7000 } }), 'string');
  assert.equal(typeof lireLogement({ nom: 'X' }), 'string');
  assert.deepEqual(lireLogement({ ...defauts, seuils: { attention: 4500.4, alerte: 7000 } }), defauts);
});

test('logement : option heures creuses', () => {
  // décochée : un seul prix, celui des heures creuses suit (même invalide ou absent)
  assert.deepEqual(lireLogement({ ...defauts, heuresCreuses: false, prix: { hp: 0.2, hc: 'x', abonnementMensuel: 10 } }),
    { ...defauts, heuresCreuses: false, prix: { hp: 0.2, hc: 0.2, abonnementMensuel: 10 } });
  assert.equal(typeof lireLogement({ ...defauts, heuresCreuses: 'non' }), 'string');
  // profil enregistré avant l'option : heures creuses
  const { heuresCreuses: _, ...ancien } = defauts;
  assert.deepEqual(fusionnerLogement(defauts, JSON.stringify({ ...ancien, nom: 'A' })), { ...defauts, nom: 'A' });
});

test('logement : valeurs enregistrées par-dessus les valeurs par défaut', () => {
  assert.equal(fusionnerLogement(defauts, null), defauts);
  assert.equal(fusionnerLogement(defauts, '{pas du json'), defauts);
  assert.equal(fusionnerLogement(defauts, JSON.stringify({ nom: 'X' })), defauts);
  const perso = { ...defauts, nom: 'Chez moi', prix: { hp: 0.25, hc: 0.18, abonnementMensuel: 0 } };
  assert.deepEqual(fusionnerLogement(defauts, JSON.stringify(perso)), perso);
});

test('base : réglages enregistrés, remplacés et supprimés', () => {
  const base = new Base(':memory:', 'Europe/Paris');
  assert.equal(base.reglage('logement'), null);
  base.ecrireReglage('logement', '{"a":1}');
  base.ecrireReglage('logement', '{"a":2}');
  assert.equal(base.reglage('logement'), '{"a":2}');
  base.ecrireReglage('logement', null);
  assert.equal(base.reglage('logement'), null);
  base.fermer();
});
