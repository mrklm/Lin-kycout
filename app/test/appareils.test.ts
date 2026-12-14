import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { couleurCategorie, FAMILLES, type Evenement, type NouvelleSignature } from '../src/commun/api.ts';
import { ecartUtilisation, etiqueter, evenementsApprentissage, lireFiche, lireSignature, reconnaitre } from '../src/server/appareils.ts';
import { Base } from '../src/server/base.ts';

const T0 = 1_797_000_000_000, S = 5_000, MIN = 60_000;
const signature: NouvelleSignature = { debut: T0, fin: T0 + 2 * MIN, puissance: 2150, duree: 2 * MIN, cycles: 1, energie: 72, source: 'apprentissage' };

test('fiche : nom nettoyé, catégorie et plaque vérifiées', () => {
  assert.deepEqual(lireFiche({ nom: '  Bouilloire   cuisine ', categorie: 'cuisine' }),
    { nom: 'Bouilloire cuisine', categorie: 'cuisine', plaque: null, couleur: null });
  assert.deepEqual(lireFiche({ nom: 'Four', categorie: 'cuisine', plaque: 3000, couleur: '#e69f00' }),
    { nom: 'Four', categorie: 'cuisine', plaque: 3000, couleur: '#E69F00' });
  assert.equal(typeof lireFiche({ nom: 'Four', categorie: 'cuisine', couleur: 'rouge' }), 'string');
  assert.equal(typeof lireFiche({ nom: 'Four', categorie: 'cuisine', couleur: '#FFF' }), 'string');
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

test('étiquettes : signature au même instant et de puissance proche, utilisée une seule fois', () => {
  const ev = (debut: number, puissance: number): Evenement =>
    ({ debut, fin: debut + MIN, puissance, duree: MIN, cycles: 1, energie: 30, enCours: false });
  const sig = (id: number, debut: number, puissance: number, nom: string) =>
    ({ ...signature, id, appareil: id * 10, debut, puissance, cree: T0, nom, couleur: null });
  const evs = [ev(T0, 2100), ev(T0 + 10 * MIN, 1200), ev(T0 + 20 * MIN, 1200), ev(T0 + 30 * MIN, 500)];
  const sigs = [
    sig(1, T0 + 5_000, 2150, 'Bouilloire'),        // 5 s d'écart : reconnue
    sig(2, T0 + 10 * MIN, 1230, 'Radiateur'),       // même instant
    sig(3, T0 + 30 * MIN, 1500, 'Four'),            // puissance trop différente
  ];
  const r = etiqueter(evs, sigs);
  assert.deepEqual(r.map(e => e.etiquette?.nom ?? null), ['Bouilloire', 'Radiateur', null, null]);
  assert.deepEqual(r[0].etiquette, { appareil: 10, nom: 'Bouilloire', couleur: null, signature: 1 });
  assert.equal(evs[0].etiquette, undefined);   // les événements d'origine ne sont pas modifiés
});

test('base : signatures d’une période avec le nom de l’appareil', () => {
  const base = new Base(':memory:', 'Europe/Paris');
  const id = base.creerAppareil({ nom: 'Lave-linge', categorie: 'lavage', plaque: null })!;
  base.ajouterSignature(id, { ...signature, source: 'journal' });
  base.ajouterSignature(id, { ...signature, debut: T0 + 2 * 3_600_000, fin: T0 + 2 * 3_600_000 + MIN, duree: MIN });
  const r = base.signaturesEntre(T0 - MIN, T0 + 3_600_000);
  assert.equal(r.length, 1);
  assert.equal(r[0].nom, 'Lave-linge');
  assert.equal(r[0].couleur, null);
  base.modifierAppareil(id, { nom: 'Lave-linge', categorie: 'lavage', plaque: null, couleur: '#009E73' });
  assert.equal(base.appareil(id)?.couleur, '#009E73');
  assert.equal(base.signaturesEntre(T0 - MIN, T0 + 3_600_000)[0].couleur, '#009E73');
  assert.equal(r[0].source, 'journal');
  base.fermer();
});

test('couleur par catégorie : nuance libre de la famille (bleu pour l’eau, rouge pour la cuisine)', () => {
  const [bClair, bMoyen, bFonce] = FAMILLES.bleu.couleurs;
  assert.equal(couleurCategorie('eau-chaude', []), bMoyen);
  assert.equal(couleurCategorie('eau-chaude', [bMoyen.toLowerCase(), null]), bFonce);
  assert.equal(couleurCategorie('eau-chaude', [bMoyen, bFonce]), bClair);
  assert.ok((FAMILLES.bleu.couleurs as readonly string[]).includes(couleurCategorie('eau-chaude', [bMoyen, bFonce, bClair])));
  assert.equal(couleurCategorie('cuisine', [bMoyen]), FAMILLES.rouge.couleurs[1]);
  const toutes = Object.values(FAMILLES).flatMap(f => f.couleurs);
  assert.equal(new Set(toutes).size, 36);
  assert.ok(toutes.every(c => /^#[0-9A-F]{6}$/.test(c)));
});

test('base : couleurs de l’ancienne palette remplacées par la famille de la catégorie', () => {
  const chemin = join(tmpdir(), `linky-palette-${process.pid}.db`);
  let base = new Base(chemin, 'Europe/Paris');
  base.creerAppareil({ nom: 'Chauffe-eau', categorie: 'eau-chaude', plaque: null, couleur: '#E69F00' });
  base.creerAppareil({ nom: 'Plaque', categorie: 'cuisine', plaque: null, couleur: '#8E44AD' });
  base.creerAppareil({ nom: 'Lampe', categorie: 'eclairage', plaque: null, couleur: '#123456' });   // choisie à la main
  base.fermer();
  const db = new DatabaseSync(chemin);
  db.exec('PRAGMA user_version = 1');   // état d'une base en 0.8.1
  db.close();
  try {
    base = new Base(chemin, 'Europe/Paris');
    const c = Object.fromEntries(base.appareils().map(a => [a.nom, a.couleur]));
    assert.deepEqual(c, { 'Chauffe-eau': FAMILLES.bleu.couleurs[1], 'Plaque': FAMILLES.rouge.couleurs[1], 'Lampe': '#123456' });
    base.fermer();
  } finally {
    for (const s of ['', '-wal', '-shm']) rmSync(chemin + s, { force: true });
  }
});

test('base : ancienne base sans colonne couleur, migrée à l’ouverture', () => {
  const chemin = join(tmpdir(), `linky-migration-${process.pid}.db`);
  const db = new DatabaseSync(chemin);
  db.exec('CREATE TABLE appareils (id INTEGER PRIMARY KEY, nom TEXT NOT NULL UNIQUE COLLATE NOCASE, categorie TEXT NOT NULL, plaque INTEGER, cree INTEGER NOT NULL)');
  db.exec(`INSERT INTO appareils (nom, categorie, plaque, cree) VALUES ('Four', 'cuisine', NULL, ${T0})`);
  db.close();
  try {
    let base = new Base(chemin, 'Europe/Paris');
    assert.equal(base.appareils()[0].couleur, FAMILLES.rouge.couleurs[1]);   // Four (cuisine) : rouge
    const id = base.creerAppareil({ nom: 'Bouilloire', categorie: 'cuisine', plaque: null, couleur: null })!;
    base.fermer();
    base = new Base(chemin, 'Europe/Paris');
    assert.equal(base.appareil(id)?.couleur, null);   // pas réattribuée aux réouvertures
    base.fermer();
  } finally {
    for (const s of ['', '-wal', '-shm']) rmSync(chemin + s, { force: true });
  }
});

// ---------- Reconnaissance automatique ----------
const H = 60 * MIN;
let idRef = 0;
const ref = (appareil: number, nom: string, puissance: number, duree: number, cycles = 1) => ({
  id: ++idRef, appareil, nom, couleur: null, debut: T0 - 48 * H + idRef * H, fin: T0 - 48 * H + idRef * H + duree,
  puissance, duree, cycles, energie: puissance * duree / H, source: 'journal' as const, cree: T0,
});
const ev = (puissance: number, duree: number, cycles = 1, enCours = false): Evenement =>
  ({ debut: T0, fin: T0 + duree, puissance, duree, cycles, energie: puissance * duree / H, enCours });
const REFS = [
  ref(1, 'Bouilloire', 2000, 3 * MIN), ref(1, 'Bouilloire', 2050, 4 * MIN),
  ref(2, 'Radiateur', 2000, 2 * H, 9),
  ref(3, 'Réfrigérateur', 110, 16 * MIN),
  ref(4, 'Four', 2400, 40 * MIN),
];

test('reconnaissance : écart d’une utilisation (puissance, durée, cycles)', () => {
  assert.equal(ecartUtilisation(ev(2000, 3 * MIN), REFS[0]), 0);
  assert.equal(ecartUtilisation(ev(1500, 3 * MIN), REFS[0]), null);   // puissance trop différente
  assert.ok((ecartUtilisation(ev(2000, 9 * MIN), REFS[0]) ?? 9) > 0.9);   // trois fois plus long
  assert.equal(ecartUtilisation(ev(2000, MIN, 1, true), REFS[0]), 0);   // en cours, encore court : pas de pénalité
});

test('reconnaissance : l’appareil le plus ressemblant, s’il ne laisse pas de doute', () => {
  const [bouilloire, radiateur, frigo, inconnu, four] = reconnaitre(
    [ev(2080, 4 * MIN), ev(1990, 110 * MIN, 8), ev(115, 15 * MIN), ev(1500, 10 * MIN), ev(2380, 45 * MIN)], REFS);
  assert.equal(bouilloire.etiquette?.nom, 'Bouilloire');
  assert.equal(bouilloire.etiquette?.auto, true);
  assert.equal(bouilloire.etiquette?.ressemblances, 2);
  assert.equal(radiateur.etiquette?.nom, 'Radiateur');
  assert.equal(frigo.etiquette, undefined);   // moins de 250 VA : trop d'appareils se ressemblent
  assert.equal(inconnu.etiquette, undefined);
  assert.equal(four.etiquette?.nom, 'Four');
  // durée sans rapport avec les utilisations connues : pas de proposition
  assert.equal(reconnaitre([ev(2000, 40 * MIN)], REFS)[0].etiquette, undefined);
});

test('reconnaissance : deux appareils trop semblables, ou événement déjà attribué : rien ne change', () => {
  const refs = [...REFS, ref(5, 'Sèche-cheveux', 2000, 3 * MIN)];
  assert.equal(reconnaitre([ev(2000, 3 * MIN)], refs)[0].etiquette, undefined);
  const attribue: Evenement = { ...ev(2000, 3 * MIN), etiquette: { appareil: 4, nom: 'Four', couleur: null, signature: 99 } };
  assert.deepEqual(reconnaitre([attribue], REFS)[0], attribue);
  assert.deepEqual(reconnaitre([ev(2000, 3 * MIN)], []), [ev(2000, 3 * MIN)]);
});
