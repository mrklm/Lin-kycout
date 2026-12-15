// Stockage SQLite (module node:sqlite intégré à Node, aucune dépendance à compiler).
//
// - mesures : chaque lecture de l'ESP32, telle quelle (données brutes)
// - minutes : agrégat par minute (moyenne, min, max, index), conservé sans limite
//   et utilisé pour les graphiques longs et les bilans journaliers

import type { MinuteRattrapee } from './rattrapage.ts';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { couleurCategorie, type Appareil, type Categorie, type FicheAppareil, type Mesure, type NouvelleSignature, type PointPuissance, type Signature } from '../commun/api.ts';
import type { LigneIntervalle } from './calculs.ts';
import { partiesLocales } from './temps.ts';

/** Index extrêmes d'une journée, pour calculer sa consommation. */
export interface LigneJour {
  jour: string;
  c0: number; c1: number;  // index HC min / max (Wh)
  p0: number; p1: number;  // index HP min / max (Wh)
  nb: number;              // minutes mesurées
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mesures (
  ts    INTEGER PRIMARY KEY,
  papp  INTEGER NOT NULL,
  iinst INTEGER NOT NULL,
  hchc  INTEGER NOT NULL,
  hchp  INTEGER NOT NULL,
  ptec  TEXT    NOT NULL
);
CREATE TABLE IF NOT EXISTS minutes (
  ts       INTEGER PRIMARY KEY,
  jour     TEXT    NOT NULL,
  heure    INTEGER NOT NULL,
  n        INTEGER NOT NULL,
  somme    INTEGER NOT NULL,
  pmin     INTEGER NOT NULL,
  pmax     INTEGER NOT NULL,
  hchc_min INTEGER NOT NULL,
  hchc_max INTEGER NOT NULL,
  hchp_min INTEGER NOT NULL,
  hchp_max INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS minutes_jour ON minutes (jour, heure);
CREATE TABLE IF NOT EXISTS appareils (
  id        INTEGER PRIMARY KEY,
  nom       TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  categorie TEXT    NOT NULL,
  plaque    INTEGER,
  cree      INTEGER NOT NULL,
  couleur   TEXT
);
CREATE TABLE IF NOT EXISTS signatures (
  id        INTEGER PRIMARY KEY,
  appareil  INTEGER NOT NULL REFERENCES appareils (id) ON DELETE CASCADE,
  debut     INTEGER NOT NULL,
  fin       INTEGER NOT NULL,
  puissance INTEGER NOT NULL,
  duree     INTEGER NOT NULL,
  cycles    INTEGER NOT NULL,
  energie   INTEGER NOT NULL,
  source    TEXT    NOT NULL,
  cree      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS signatures_appareil ON signatures (appareil);
CREATE TABLE IF NOT EXISTS reglages (
  cle    TEXT PRIMARY KEY,
  valeur TEXT NOT NULL
);
`;

/** Palette des versions 0.8.x, remplacée par le nuancier en familles. */
const ANCIENNE_PALETTE = [
  '#E69F00', '#56B4E9', '#009E73', '#D55E00', '#CC79A7', '#0072B2',
  '#F0C808', '#8E44AD', '#2ECC71', '#E74C3C', '#16A085', '#7F8C8D',
];

const mediane = (v: number[]): number | null => {
  if (!v.length) return null;
  const t = [...v].sort((a, b) => a - b), m = t.length >> 1;
  return Math.round(t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2);
};

export class Base {
  readonly db: DatabaseSync;
  readonly fuseau: string;
  private insererMesure: StatementSync;
  private insererMinute: StatementSync;

  constructor(chemin: string, fuseau: string) {
    this.fuseau = fuseau;
    this.db = new DatabaseSync(chemin);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA);
    // Bases créées avant la 0.8.0 : ajout de la couleur des appareils
    const colonnes = this.db.prepare('PRAGMA table_info(appareils)').all().map(c => String(c.name));
    if (!colonnes.includes('couleur')) this.db.exec('ALTER TABLE appareils ADD COLUMN couleur TEXT');
    // Version 1 (0.8.1) : une couleur de la famille de leur catégorie pour les appareils créés sans couleur.
    // Fait une seule fois : un appareil remis ensuite sur « couleur du thème » le reste.
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0) < 1) {
      const lignes = this.db.prepare('SELECT id, categorie, couleur FROM appareils ORDER BY id').all();
      const prises = lignes.map(l => (l.couleur === null ? null : String(l.couleur)));
      const maj = this.db.prepare('UPDATE appareils SET couleur = ? WHERE id = ?');
      lignes.forEach((l, i) => {
        if (prises[i] !== null) return;
        prises[i] = couleurCategorie(String(l.categorie) as Categorie, prises);
        maj.run(prises[i], Number(l.id));
      });
      this.db.exec('PRAGMA user_version = 1');
    }
    // Version 2 (0.9.0) : les couleurs de l'ancienne palette (0.8.x) passent à la famille de la catégorie
    if (Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0) < 2) {
      const lignes = this.db.prepare('SELECT id, categorie, couleur FROM appareils ORDER BY id').all();
      const prises = lignes.map(l => (l.couleur === null ? null : String(l.couleur).toUpperCase()));
      const maj = this.db.prepare('UPDATE appareils SET couleur = ? WHERE id = ?');
      lignes.forEach((l, i) => {
        if (prises[i] === null || !ANCIENNE_PALETTE.includes(prises[i])) return;
        prises[i] = null;
        prises[i] = couleurCategorie(String(l.categorie) as Categorie, prises);
        maj.run(prises[i], Number(l.id));
      });
      this.db.exec('PRAGMA user_version = 2');
    }
    this.insererMesure = this.db.prepare(
      'INSERT OR IGNORE INTO mesures (ts, papp, iinst, hchc, hchp, ptec) VALUES (?, ?, ?, ?, ?, ?)');
    this.insererMinute = this.db.prepare(`
      INSERT INTO minutes (ts, jour, heure, n, somme, pmin, pmax, hchc_min, hchc_max, hchp_min, hchp_max)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (ts) DO UPDATE SET
        n = n + 1,
        somme = somme + excluded.somme,
        pmin = min(pmin, excluded.pmin),
        pmax = max(pmax, excluded.pmax),
        hchc_min = min(hchc_min, excluded.hchc_min),
        hchc_max = max(hchc_max, excluded.hchc_max),
        hchp_min = min(hchp_min, excluded.hchp_min),
        hchp_max = max(hchp_max, excluded.hchp_max)`);
  }

  ajouter(m: Mesure): void {
    const minute = m.ts - (m.ts % 60_000);
    const { jour, heure } = partiesLocales(m.ts, this.fuseau);
    this.db.exec('BEGIN');
    try {
      this.insererMesure.run(m.ts, m.papp, m.iinst, m.hchc, m.hchp, m.ptec);
      this.insererMinute.run(minute, jour, heure, m.papp, m.papp, m.papp, m.hchc, m.hchc, m.hchp, m.hchp);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /**
   * Minutes reconstituées après un trou de collecte (voir rattrapage.ts). Une minute déjà en base n'est pas touchée.
   * `n` : nombre de mesures qu'aurait comptées la minute (60 s / intervalle), pour peser autant qu'une minute normale.
   */
  ajouterMinutesRattrapees(lignes: MinuteRattrapee[], n: number): number {
    const inserer = this.db.prepare(`
      INSERT OR IGNORE INTO minutes (ts, jour, heure, n, somme, pmin, pmax, hchc_min, hchc_max, hchp_min, hchp_max)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    let ajoutees = 0;
    this.db.exec('BEGIN');
    try {
      for (const l of lignes) {
        const { jour, heure } = partiesLocales(l.ts, this.fuseau);
        ajoutees += Number(inserer.run(l.ts, jour, heure, n, l.papp * n, l.papp, l.papp, l.hchc0, l.hchc1, l.hchp0, l.hchp1).changes);
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return ajoutees;
  }

  derniere(): Mesure | null {
    const r = this.db.prepare('SELECT * FROM mesures ORDER BY ts DESC LIMIT 1').get();
    return r ? (r as unknown as Mesure) : null;
  }

  /** Mesures brutes depuis `de` (ms). */
  serieBrute(de: number): PointPuissance[] {
    const lignes = this.db.prepare('SELECT ts, papp FROM mesures WHERE ts >= ? ORDER BY ts').all(de);
    return lignes.map(l => {
      const v = Number(l.papp);
      return { t: Number(l.ts), moy: v, min: v, max: v };
    });
  }

  /** Mesures brutes (horodatage, puissance) entre `de` et `a` exclus. */
  mesuresEntre(de: number, a: number): { ts: number; papp: number }[] {
    return this.db.prepare('SELECT ts, papp FROM mesures WHERE ts >= ? AND ts < ? ORDER BY ts').all(de, a)
      .map(l => ({ ts: Number(l.ts), papp: Number(l.papp) }));
  }

  /** Puissance regroupée par intervalles de `pas` ms depuis `de`. */
  serieAgregee(de: number, pas: number): PointPuissance[] {
    const lignes = this.db.prepare(`
      SELECT (ts / CAST(? AS INTEGER)) * CAST(? AS INTEGER) AS t, CAST(SUM(somme) AS REAL) / SUM(n) AS moy, MIN(pmin) AS min, MAX(pmax) AS max
      FROM minutes WHERE ts >= ? GROUP BY t ORDER BY t`).all(pas, pas, de);
    return lignes.map(l => ({ t: Number(l.t), moy: Math.round(Number(l.moy)), min: Number(l.min), max: Number(l.max) }));
  }

  /** Index extrêmes par intervalles de `pas` ms depuis `de`. */
  lignesIntervalles(de: number, pas: number): LigneIntervalle[] {
    const lignes = this.db.prepare(`
      SELECT (ts / CAST(? AS INTEGER)) * CAST(? AS INTEGER) AS t, MIN(hchc_min) AS c0, MAX(hchc_max) AS c1, MIN(hchp_min) AS p0, MAX(hchp_max) AS p1
      FROM minutes WHERE ts >= ? GROUP BY t ORDER BY t`).all(pas, pas, de);
    return lignes as unknown as LigneIntervalle[];
  }

  /** Index de début et de fin de chaque jour entre `de` et `a` inclus (AAAA-MM-JJ). */
  lignesJours(de: string, a: string): LigneJour[] {
    const lignes = this.db.prepare(`
      SELECT jour, MIN(hchc_min) AS c0, MAX(hchc_max) AS c1, MIN(hchp_min) AS p0, MAX(hchp_max) AS p1, COUNT(*) AS nb
      FROM minutes WHERE jour BETWEEN ? AND ? GROUP BY jour ORDER BY jour`).all(de, a);
    return lignes as unknown as LigneJour[];
  }

  /** Index extrêmes et nombre de minutes mesurées entre `de` et `a` exclus (ms). */
  indexEntre(de: number, a: number): { c0: number; c1: number; p0: number; p1: number; nb: number } | null {
    const r = this.db.prepare(`
      SELECT MIN(hchc_min) AS c0, MAX(hchc_max) AS c1, MIN(hchp_min) AS p0, MAX(hchp_max) AS p1, COUNT(*) AS nb
      FROM minutes WHERE ts >= ? AND ts < ?`).get(de, a);
    if (!r || !Number(r.nb)) return null;
    return { c0: Number(r.c0), c1: Number(r.c1), p0: Number(r.p0), p1: Number(r.p1), nb: Number(r.nb) };
  }

  /** Puissance maximale d'un jour (VA) et la minute où elle a été atteinte. */
  pic(jour: string): { va: number; ts: number } | null {
    const r = this.db.prepare('SELECT ts, pmax FROM minutes WHERE jour = ? ORDER BY pmax DESC, ts LIMIT 1').get(jour);
    return r ? { va: Number(r.pmax), ts: Number(r.ts) } : null;
  }

  /** Talon de nuit par jour : plus petite moyenne minute entre 1 h et 5 h (VA). */
  talons(de: string, a: string): Map<string, number> {
    const lignes = this.db.prepare(`
      SELECT jour, MIN(CAST(somme AS REAL) / n) AS talon FROM minutes
      WHERE jour BETWEEN ? AND ? AND heure BETWEEN 1 AND 4
      GROUP BY jour`).all(de, a);
    return new Map(lignes.map(l => [String(l.jour), Math.round(Number(l.talon))]));
  }

  /** Puissance moyenne (VA) par heure de la journée, depuis le jour `de`. */
  profilHoraire(de: string): (number | null)[] {
    const lignes = this.db.prepare(`
      SELECT heure, CAST(SUM(somme) AS REAL) / SUM(n) AS moy FROM minutes
      WHERE jour >= ? GROUP BY heure`).all(de);
    const heures: (number | null)[] = Array(24).fill(null);
    for (const l of lignes) heures[Number(l.heure)] = Math.round(Number(l.moy));
    return heures;
  }

  /**
   * Changements de période (PTEC) depuis `de` : première mesure de chaque nouvelle période.
   * Un changement après un trou de plus de `trou` ms est ignoré (heure trop imprécise).
   */
  bascules(de: number, trou = 120_000): { ts: number; vers: 'HC' | 'HP' }[] {
    return this.db.prepare(`
      SELECT ts, ptec FROM (
        SELECT ts, ptec, LAG(ptec) OVER (ORDER BY ts) AS avant, LAG(ts) OVER (ORDER BY ts) AS ts_avant
        FROM mesures WHERE ts >= ?
      ) WHERE avant IS NOT NULL AND substr(ptec, 1, 2) <> substr(avant, 1, 2) AND ts - ts_avant <= ?
        AND substr(ptec, 1, 2) IN ('HC', 'HP')`).all(de, trou)
      .map(l => ({ ts: Number(l.ts), vers: String(l.ptec).slice(0, 2) as 'HC' | 'HP' }));
  }

  /** Horodatage de la plus ancienne mesure brute depuis `de`. */
  premiereMesure(de: number): number | null {
    const r = this.db.prepare('SELECT MIN(ts) AS t FROM mesures WHERE ts >= ?').get(de);
    return r?.t === null || r?.t === undefined ? null : Number(r.t);
  }

  compter(): { nbMesures: number; nbMinutes: number; premiere: number | null } {
    const m = this.db.prepare('SELECT COUNT(*) AS n, MIN(ts) AS premiere FROM mesures').get()!;
    const mi = this.db.prepare('SELECT COUNT(*) AS n, MIN(ts) AS premiere FROM minutes').get()!;
    const premiere = mi.premiere ?? m.premiere;
    return { nbMesures: Number(m.n), nbMinutes: Number(mi.n), premiere: premiere === null ? null : Number(premiere) };
  }

  /** Supprime les mesures brutes antérieures à `avant` (les minutes sont conservées). */
  purger(avant: number): number {
    return Number(this.db.prepare('DELETE FROM mesures WHERE ts < ?').run(avant).changes);
  }

  // ---------- Appareils ----------

  appareils(): Appareil[] {
    const signatures = new Map<number, Signature[]>();
    for (const l of this.db.prepare('SELECT * FROM signatures ORDER BY debut DESC').all()) {
      const s = l as unknown as Signature;
      const liste = signatures.get(s.appareil) ?? [];
      liste.push(s);
      signatures.set(s.appareil, liste);
    }
    return this.db.prepare('SELECT * FROM appareils ORDER BY nom').all().map(l => {
      const id = Number(l.id);
      const sig = signatures.get(id) ?? [];
      return {
        id, nom: String(l.nom), categorie: String(l.categorie) as Categorie,
        plaque: l.plaque === null ? null : Number(l.plaque),
        couleur: l.couleur === null || l.couleur === undefined ? null : String(l.couleur), cree: Number(l.cree),
        signatures: sig,
        puissance: mediane(sig.map(s => s.puissance)),
        duree: mediane(sig.map(s => s.duree)),
      };
    });
  }

  appareil(id: number): Appareil | null {
    return this.appareils().find(a => a.id === id) ?? null;
  }

  /** Crée un appareil ; renvoie null si le nom est déjà pris. */
  creerAppareil(f: FicheAppareil): number | null {
    try {
      const r = this.db.prepare('INSERT INTO appareils (nom, categorie, plaque, couleur, cree) VALUES (?, ?, ?, ?, ?)')
        .run(f.nom, f.categorie, f.plaque, f.couleur ?? null, Date.now());
      return Number(r.lastInsertRowid);
    } catch (e) {
      if (String(e).includes('UNIQUE')) return null;
      throw e;
    }
  }

  /** Modifie un appareil ; false si absent, null si le nom est déjà pris. */
  modifierAppareil(id: number, f: FicheAppareil): boolean | null {
    try {
      return Number(this.db.prepare('UPDATE appareils SET nom = ?, categorie = ?, plaque = ?, couleur = ? WHERE id = ?')
        .run(f.nom, f.categorie, f.plaque, f.couleur ?? null, id).changes) > 0;
    } catch (e) {
      if (String(e).includes('UNIQUE')) return null;
      throw e;
    }
  }

  // ---------- Réglages (clé → texte) ----------

  reglage(cle: string): string | null {
    const l = this.db.prepare('SELECT valeur FROM reglages WHERE cle = ?').get(cle);
    return l ? String(l.valeur) : null;
  }

  /** Enregistre un réglage ; null le supprime. */
  ecrireReglage(cle: string, valeur: string | null): void {
    if (valeur === null) this.db.prepare('DELETE FROM reglages WHERE cle = ?').run(cle);
    else this.db.prepare('INSERT INTO reglages (cle, valeur) VALUES (?, ?) ON CONFLICT (cle) DO UPDATE SET valeur = excluded.valeur').run(cle, valeur);
  }

  /** Supprime un appareil et ses signatures. */
  supprimerAppareil(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM appareils WHERE id = ?').run(id).changes) > 0;
  }

  ajouterSignature(appareil: number, s: NouvelleSignature): number {
    const r = this.db.prepare(`
      INSERT INTO signatures (appareil, debut, fin, puissance, duree, cycles, energie, source, cree)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(appareil, s.debut, s.fin, s.puissance, s.duree, s.cycles, s.energie, s.source, Date.now());
    return Number(r.lastInsertRowid);
  }

  /** Signatures dont le début tombe entre `de` et `a`, avec le nom de leur appareil. */
  signaturesEntre(de: number, a: number): (Signature & { nom: string; couleur: string | null })[] {
    return this.db.prepare(`
      SELECT s.*, a.nom, a.couleur FROM signatures s JOIN appareils a ON a.id = s.appareil
      WHERE s.debut >= ? AND s.debut < ? ORDER BY s.debut`).all(de, a) as unknown as (Signature & { nom: string; couleur: string | null })[];
  }

  /** Toutes les signatures, avec le nom et la couleur de leur appareil (références de la reconnaissance). */
  toutesSignatures(): (Signature & { nom: string; couleur: string | null })[] {
    return this.db.prepare(`
      SELECT s.*, a.nom, a.couleur FROM signatures s JOIN appareils a ON a.id = s.appareil
      ORDER BY s.debut`).all() as unknown as (Signature & { nom: string; couleur: string | null })[];
  }

  supprimerSignature(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM signatures WHERE id = ?').run(id).changes) > 0;
  }

  fermer(): void {
    this.db.close();
  }
}
