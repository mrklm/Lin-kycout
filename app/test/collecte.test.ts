import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Base } from '../src/server/base.ts';
import { Collecteur, lireReponseEsp } from '../src/server/collecteur.ts';

// Réponse réelle de l'ESP32 (firmware actuel)
const REPONSE = {
  papp: 340, iinst: 1, hchc: 6949670, hchp: 10090675, isousc: 45, ptec: 'HC..',
  jour_hc: 0.874, jour_hp: 0, cout_jour: 0.14, depuis_minuit: false,
  age_s: 0, lignes_ok: 9780, erreurs: 1, octets: 151154, brut: '...',
};

test('lecture d’une réponse valide de l’ESP32', () => {
  const l = lireReponseEsp(REPONSE);
  assert.ok(l);
  assert.equal(l.papp, 340);
  assert.equal(l.ptec, 'HC..');
  assert.equal(l.isousc, 45);
  assert.equal(l.erreurs, 1);
});

test('valeurs pas encore reçues (-1) ou réponse invalide : rejet', () => {
  assert.equal(lireReponseEsp({ ...REPONSE, papp: -1 }), null);
  assert.equal(lireReponseEsp({ ...REPONSE, hchc: -1 }), null);
  assert.equal(lireReponseEsp({ ...REPONSE, ptec: '' }), null);
  assert.equal(lireReponseEsp({ ...REPONSE, papp: '340' }), null);
  assert.equal(lireReponseEsp(null), null);
  assert.equal(lireReponseEsp('texte'), null);
});

test('option Base : index BASE dans hchp, hchc à 0, période TH.. comptée en heures pleines', () => {
  const l = lireReponseEsp({ ...REPONSE, hchc: 0, hchp: 1234567, ptec: 'TH..', optarif: 'BASE' });
  assert.ok(l);
  assert.equal(l.hchc, 0);
  assert.equal(l.hchp, 1234567);
  assert.equal(l.ptec, 'HP..');
  assert.equal(l.optarif, 'BASE');
  assert.equal(lireReponseEsp({ ...REPONSE, hchc: 0, hchp: 0, ptec: 'TH..' }), null);   // aucun index reçu
  assert.equal(lireReponseEsp(REPONSE)?.optarif, null);   // ancien firmware : pas d'OPTARIF
});

let esp: Server;
let reponse: unknown = REPONSE;
let url = '';

before(async () => {
  esp = createServer((req, res) => {
    if (req.url !== '/json') { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reponse));
  });
  await new Promise<void>(ok => esp.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(esp.address() as AddressInfo).port}`;
});
after(() => esp.close());

test('le collecteur enregistre les mesures et agrège par minute', async () => {
  const base = new Base(':memory:', 'Europe/Paris');
  const c = new Collecteur(base, url, 5000);

  await c.interroger();
  reponse = { ...REPONSE, papp: 660, hchc: REPONSE.hchc + 2 };
  await new Promise(ok => setTimeout(ok, 5));
  await c.interroger();

  assert.equal(c.etat.joignable, true);
  assert.equal(c.etat.ticMuette, false);
  assert.equal(c.isousc, 45);
  assert.equal(base.compter().nbMesures, 2);
  assert.equal(base.derniere()?.papp, 660);

  const points = base.serieAgregee(0, 60_000);
  const totalN = points.length;
  assert.ok(totalN >= 1 && totalN <= 2);
  if (totalN === 1) assert.deepEqual([points[0].moy, points[0].min, points[0].max], [500, 340, 660]);
  base.fermer();
});

test('TIC muette : l’ESP32 répond mais ses valeurs sont périmées', async () => {
  const base = new Base(':memory:', 'Europe/Paris');
  const c = new Collecteur(base, url, 5000);
  reponse = { ...REPONSE, age_s: 9999 };
  await c.interroger();
  assert.equal(c.etat.joignable, true);
  assert.equal(c.etat.ticMuette, true);
  assert.equal(base.compter().nbMesures, 0);
  base.fermer();
});

test('ESP32 injoignable', async () => {
  const base = new Base(':memory:', 'Europe/Paris');
  const c = new Collecteur(base, 'http://127.0.0.1:9', 5000);
  await c.interroger();
  assert.equal(c.etat.joignable, false);
  assert.ok(c.etat.derniereErreur);
  base.fermer();
});

test('un index qui recule est ignoré', async () => {
  const base = new Base(':memory:', 'Europe/Paris');
  const c = new Collecteur(base, url, 5000);
  reponse = REPONSE;
  await c.interroger();
  reponse = { ...REPONSE, hchp: REPONSE.hchp - 500 };
  await new Promise(ok => setTimeout(ok, 5));
  await c.interroger();
  assert.equal(base.compter().nbMesures, 1);
  base.fermer();
});

test('regroupement par intervalles de plusieurs minutes', () => {
  const base = new Base(':memory:', 'Europe/Paris');
  const t0 = Date.UTC(2026, 11, 11, 10, 0);
  for (let i = 0; i < 30; i++) {
    base.ajouter({ ts: t0 + i * 60_000, papp: 100 + i, iinst: 1, hchc: 1000 + i, hchp: 5000, ptec: 'HC..' });
  }
  const q = 15 * 60_000;
  const points = base.serieAgregee(t0, q);
  assert.deepEqual(points.map(p => p.t), [t0, t0 + q]);
  assert.deepEqual([points[0].min, points[0].max], [100, 114]);
  const lignes = base.lignesIntervalles(t0, q);
  assert.equal(lignes.length, 2);
  assert.deepEqual([lignes[0].c0, lignes[0].c1, lignes[1].c0], [1000, 1014, 1015]);
  base.fermer();
});
