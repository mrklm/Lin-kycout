import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Mesure } from '../src/commun/api.ts';
import { Base } from '../src/server/base.ts';
import { Collecteur } from '../src/server/collecteur.ts';
import { lireHisto, reconstituer } from '../src/server/rattrapage.ts';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 15, 8, 0);   // 9 h à Paris
const mesure = (ts: number, hchc: number, hchp: number, ptec = 'HP..'): Mesure => ({ ts, papp: 500, iinst: 2, hchc, hchp, ptec });

test('trou de 30 min couvert par les minutes de l’ESP32 : index reconstitués, totaux exacts', () => {
  const avant = mesure(T0 + 10_000, 1000, 5000);
  const apres = mesure(T0 + 31 * MIN + 10_000, 1000, 5600);   // 600 Wh en heures pleines
  // ESP32 lu 2 s après : 60 minutes, 2 000 VA pendant les 15 premières minutes du trou, 400 VA ensuite
  const lecture = apres.ts + 2000;
  const min = Array.from({ length: 60 }, (_, i) => {
    const t = lecture - (60 - i) * MIN;
    return t >= T0 + MIN && t < T0 + 16 * MIN ? 2000 : 400;
  });
  const lignes = reconstituer(avant, apres, { min }, lecture);
  assert.equal(lignes.length, 30);                       // de 9 h 01 à 9 h 30
  assert.equal(lignes[0].ts, T0 + MIN);
  assert.equal(lignes[0].hchp0, 5000);
  assert.equal(lignes.at(-1)!.hchp1, 5600);              // tombe juste sur l'index d'après
  assert.ok(lignes.every(l => l.hchc0 === 1000 && l.hchc1 === 1000));
  for (let i = 1; i < lignes.length; i++) assert.equal(lignes[i].hchp0, lignes[i - 1].hchp1);
  // une minute à 2 000 VA reçoit 5 fois l'énergie d'une minute à 400 VA
  const e = (i: number) => lignes[i].hchp1 - lignes[i].hchp0;
  assert.equal(lignes[0].papp, 2000);
  assert.ok(Math.abs(e(2) / e(25) - 5) < 0.6);
});

test('trou de 2 h : quarts d’heure datés pour le partage HP / HC', () => {
  const avant = mesure(T0, 1000, 5000, 'HC..');
  const apres = mesure(T0 + 2 * 3_600_000 + 5000, 1300, 5400);
  const debut = T0 / 1000;
  // 4 quarts d'heure en HC, puis 4 en HP
  const q = Array.from({ length: 8 }, (_, i) => [debut + i * 900, 800, i < 4 ? 0 : 100, i < 4 ? 75 : 0] as [number, number, number, number]);
  const lignes = reconstituer(avant, apres, { min: [], q }, apres.ts + 1000);
  assert.equal(lignes.length, 119);                      // 9 h 01 à 10 h 59
  assert.equal(lignes.at(-1)!.hchc1, 1300);
  assert.equal(lignes.at(-1)!.hchp1, 5400);
  const premiereHeure = lignes.filter(l => l.ts < T0 + 3_600_000);
  assert.ok(premiereHeure.every(l => l.hchp1 === 5000));   // rien en HP pendant les quarts d'heure HC
  assert.ok(lignes.filter(l => l.ts >= T0 + 3_600_000).every(l => l.hchc0 === 1300));
});

test('ESP32 redémarré pendant le trou : seules les minutes qu’il connaît sont rendues', () => {
  const avant = mesure(T0, 1000, 5000);
  const apres = mesure(T0 + 60 * MIN + 5000, 1000, 5300);
  const lecture = apres.ts + 1000;
  // 10 minutes depuis le redémarrage ; quarts d'heure non datés (pas encore d'heure NTP)
  const lignes = reconstituer(avant, apres, { min: Array(10).fill(300), q: [[0, 300, 50, 0]] }, lecture);
  assert.equal(lignes.length, 10);
  assert.equal(lignes.at(-1)!.hchp1, 5300);
  assert.ok(lignes[0].hchp0 > 5200);                      // l'énergie des 49 minutes inconnues est passée avant
  assert.deepEqual(reconstituer(avant, apres, { min: [] }, lecture), []);
  assert.deepEqual(reconstituer(avant, mesure(T0 + 30_000, 1000, 5001), { min: [300] }, T0 + 31_000), []);   // pas de minute entière
});

test('lecture de /histo', () => {
  assert.deepEqual(lireHisto({ min: [1, -1], q: [[1, 2, 3, 4], [1, 2]], en_cours: [5, 6, 7, 8] }),
    { min: [1, -1], q: [[1, 2, 3, 4]], en_cours: [5, 6, 7, 8] });
  assert.deepEqual(lireHisto({ min: [], quart: [] }), { min: [], q: undefined, en_cours: undefined });
  assert.equal(lireHisto({ quart: [] }), null);
  assert.equal(lireHisto(null), null);
});

test('le collecteur comble un trou à la reprise de la collecte', async () => {
  const maintenant = Date.now();
  const json = { papp: 400, iinst: 2, hchc: 1000, hchp: 5100, isousc: 45, ptec: 'HP..', age_s: 0, lignes_ok: 10, erreurs: 0 };
  const esp = createServer((req, res) => {
    const corps = req.url === '/json' ? json : req.url === '/histo' ? { min: Array(60).fill(400) } : null;
    if (!corps) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(corps));
  });
  await new Promise<void>(ok => esp.listen(0, '127.0.0.1', ok));
  const base = new Base(':memory:', 'Europe/Paris');
  base.ajouter(mesure(maintenant - 20 * MIN, 1000, 5000));   // dernière mesure avant le trou
  const c = new Collecteur(base, `http://127.0.0.1:${(esp.address() as AddressInfo).port}`, 5000);
  await c.interroger();
  esp.close();
  assert.ok(c.etat.rattrapage);
  assert.ok(c.etat.rattrapage.minutes >= 18 && c.etat.rattrapage.minutes <= 20);
  assert.equal(base.compter().nbMinutes, 2 + c.etat.rattrapage.minutes);
  const lignes = base.lignesIntervalles(0, 3_600_000 * 24);
  assert.deepEqual([lignes[0].p0, lignes.at(-1)!.p1], [5000, 5100]);
  // une minute rattrapée pèse autant qu'une minute normale (12 mesures de 5 s)
  assert.ok(base.serieAgregee(0, 60_000).some(p => p.moy === 400));
  base.fermer();
});
