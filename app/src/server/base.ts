// Stockage SQLite (module node:sqlite intégré à Node, aucune dépendance à compiler).
//
// - mesures : chaque lecture de l'ESP32, telle quelle (données brutes)
// - minutes : agrégat par minute (moyenne, min, max, index), conservé sans limite
//   et utilisé pour les graphiques longs et les bilans journaliers

import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { Mesure, PointPuissance } from '../commun/api.ts';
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
`;

export class Base {
  readonly db: DatabaseSync;
  readonly fuseau: string;
  private insererMesure: StatementSync;
  private insererMinute: StatementSync;

  constructor(chemin: string, fuseau: string) {
    this.fuseau = fuseau;
    this.db = new DatabaseSync(chemin);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.db.exec(SCHEMA);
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

  fermer(): void {
    this.db.close();
  }
}
