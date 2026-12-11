import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Base } from '../src/server/base.ts';
import { deduirePlages, type Bascule } from '../src/server/plages.ts';
import { debutJour } from '../src/server/temps.ts';

const P = 'Europe/Paris', MIN = 60_000, H = 60 * MIN;
const a = (jour: string, h: number, m: number, s = 0) => debutJour(jour, P) + h * H + m * MIN + s * 1000;

test('deux plages HC par jour, sur plusieurs jours, à quelques secondes près', () => {
  const b: Bascule[] = [];
  for (const j of ['2026-12-08', '2026-12-09', '2026-12-10']) {
    b.push({ ts: a(j, 2, 0, 3), vers: 'HC' }, { ts: a(j, 7, 0, 4), vers: 'HP' });
    b.push({ ts: a(j, 14, 0, 2), vers: 'HC' }, { ts: a(j, 17, 0, 5), vers: 'HP' });
  }
  const r = deduirePlages(b, P, 3);
  assert.deepEqual(r.plages, [{ debut: 120, fin: 420 }, { debut: 840, fin: 1020 }]);
  assert.equal(r.complet, true);
  assert.equal(r.dureeMinutes, 8 * 60);
});

test('plage à cheval sur minuit (22 h 30 – 6 h 30)', () => {
  const r = deduirePlages([
    { ts: a('2026-12-09', 22, 30), vers: 'HC' },
    { ts: a('2026-12-10', 6, 30), vers: 'HP' },
  ], P, 2);
  assert.deepEqual(r.plages, [{ debut: 1350, fin: 390 }]);
  assert.equal(r.dureeMinutes, 8 * 60);
});

test('horaires incomplets : borne inconnue à null', () => {
  // collecte démarrée pendant une plage HC : on n'a vu que sa fin, puis le début de la suivante
  const r = deduirePlages([
    { ts: a('2026-12-11', 15, 44), vers: 'HP' },
    { ts: a('2026-12-11', 23, 0), vers: 'HC' },
  ], P, 0.4);
  assert.deepEqual(r.plages, [{ debut: null, fin: 944 }, { debut: 1380, fin: null }]);
  assert.equal(r.complet, false);
  assert.equal(r.dureeMinutes, null);
  assert.deepEqual(deduirePlages([], P, 0).plages, []);
});

test('horaire autour de minuit regroupé (23 h 58 et 0 h 02)', () => {
  const r = deduirePlages([
    { ts: a('2026-12-09', 23, 58), vers: 'HC' }, { ts: a('2026-12-10', 6, 0), vers: 'HP' },
    { ts: a('2026-12-11', 0, 2), vers: 'HC' }, { ts: a('2026-12-11', 6, 0), vers: 'HP' },
  ], P, 2);
  assert.equal(r.plages.length, 1);
  assert.equal(r.plages[0].fin, 360);
});

test('base : bascules de PTEC, trou de mesure ignoré', () => {
  const base = new Base(':memory:', P);
  const t0 = a('2026-12-10', 1, 59);
  const m = (ts: number, ptec: string) => base.ajouter({ ts, papp: 300, iinst: 1, hchc: 1, hchp: 1, ptec });
  m(t0, 'HP..'); m(t0 + 5000, 'HP..'); m(t0 + 65_000, 'HC..');     // passage normal à 2 h 00
  m(t0 + 70_000, 'HC..'); m(t0 + 4 * H, 'HP..');                    // trou de 4 h : heure inconnue
  const r = base.bascules(t0 - MIN);
  assert.deepEqual(r, [{ ts: t0 + 65_000, vers: 'HC' }]);
  base.fermer();
});
