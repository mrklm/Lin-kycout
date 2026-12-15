// Rattrapage d'un trou de collecte (NAS qui ne joignait plus l'ESP32, conteneur arrêté…).
//
// Pendant le trou, le compteur a continué de compter : l'écart d'index entre la dernière mesure
// avant le trou et la première après donne l'énergie exacte (HP et HC). L'ESP32, lui, garde en
// mémoire (GET /histo) les 60 dernières minutes (puissance moyenne par minute) et les quarts
// d'heure des dernières 24 h (puissance moyenne, Wh HP, Wh HC). On s'en sert pour répartir
// cette énergie dans le temps : une ligne par minute retrouvée, avec des index reconstitués.
// Les minutes dont l'ESP32 ne sait rien (il a redémarré, par exemple) restent vides ; leur part
// d'énergie (estimée à la puissance moyenne du trou) décale quand même les index.
// Les mesures brutes ne sont pas recréées : le journal des événements garde son trou.

import type { Mesure } from '../commun/api.ts';

const MINUTE = 60_000;

/** Réponse de GET /histo (firmware 0.20.0 et suivants ; `q` et `en_cours` absents avant). */
export interface HistoEsp {
  min: number[];                                 // VA par minute, du plus ancien au plus récent, -1 = aucune
  q?: [number, number, number, number][];        // [début (heure Unix, 0 = heure inconnue), VA, Wh HP, Wh HC]
  en_cours?: [number, number, number, number];
}

/** Minute reconstituée : puissance moyenne et index à son début et à sa fin. */
export interface MinuteRattrapee {
  ts: number;          // début de la minute (ms)
  papp: number;        // VA
  hchc0: number; hchc1: number;
  hchp0: number; hchp1: number;
}

const debutMinute = (t: number) => t - (t % MINUTE);

/** Lit la réponse JSON de /histo ; null si elle n'a pas la forme attendue. */
export function lireHisto(json: unknown): HistoEsp | null {
  if (typeof json !== 'object' || json === null) return null;
  const o = json as Record<string, unknown>;
  if (!Array.isArray(o.min) || !o.min.every(v => typeof v === 'number')) return null;
  const quart = (v: unknown): v is [number, number, number, number] =>
    Array.isArray(v) && v.length === 4 && v.every(x => typeof x === 'number');
  return {
    min: o.min as number[],
    q: Array.isArray(o.q) ? o.q.filter(quart) : undefined,
    en_cours: quart(o.en_cours) ? o.en_cours : undefined,
  };
}

/**
 * Minutes à rattraper entre `avant` (dernière mesure avant le trou) et `apres` (première après),
 * d'après l'historique de l'ESP32 lu à l'instant `lecture` (horloge du NAS).
 * Les minutes de `avant` et de `apres` elles-mêmes sont déjà en base : seules celles d'entre les deux sont rendues.
 */
export function reconstituer(avant: Mesure, apres: Mesure, histo: HistoEsp, lecture: number): MinuteRattrapee[] {
  const premiere = debutMinute(avant.ts) + MINUTE;
  const derniere = debutMinute(apres.ts) - MINUTE;
  const dHp = apres.hchp - avant.hchp, dHc = apres.hchc - avant.hchc;
  if (derniere < premiere || dHp < 0 || dHc < 0) return [];

  // Puissance de chaque minute du trou, d'après l'ESP32
  const puissance = new Map<number, number>();
  const partHp = new Map<number, number>();   // part HP de l'énergie de la minute (0 à 1), si connue
  // 1. Quarts d'heure datés : puissance moyenne et partage HP / HC
  const quarts = [...(histo.q ?? []), ...(histo.en_cours ? [histo.en_cours] : [])];
  for (const [debut, va, hp, hc] of quarts) {
    if (debut <= 0) continue;   // quart d'heure d'avant l'heure NTP : impossible à placer
    for (let t = debut * 1000; t < (debut + 900) * 1000; t += MINUTE) {
      if (t < premiere || t > derniere) continue;
      if (va >= 0) puissance.set(t, va);
      if (hp >= 0 && hc >= 0 && hp + hc > 0) partHp.set(t, hp / (hp + hc));
    }
  }
  // 2. Minutes de la dernière heure, plus précises : la plus récente s'est terminée dans la minute
  //    qui précède la lecture (30 s plus tôt en moyenne), d'où un milieu ≈ lecture - (n - i) minutes.
  const n = histo.min.length;
  histo.min.forEach((va, i) => {
    const t = debutMinute(lecture - (n - i) * MINUTE);
    if (va >= 0 && t >= premiere && t <= derniere) puissance.set(t, va);
  });
  if (puissance.size === 0) return [];

  // Énergie de chaque minute du trou (Wh ≈ VA / 60). Une minute dont l'ESP32 ne sait rien reçoit
  // la puissance moyenne des autres : elle n'est pas enregistrée, mais sa part d'énergie décale les index.
  // Le tout est ensuite ramené à l'énergie réellement comptée par le compteur.
  const minutes: number[] = [];
  for (let t = premiere; t <= derniere; t += MINUTE) minutes.push(t);
  const moyenne = [...puissance.values()].reduce((a, b) => a + b, 0) / puissance.size;
  const estime = minutes.map(t => (puissance.get(t) ?? moyenne) / 60);
  const somme = estime.reduce((a, b) => a + b, 0);
  const total = dHp + dHc;
  const energie = estime.map(e => (somme > 0 ? (e * total) / somme : total / minutes.length));

  // Partage HP / HC : celui du quart d'heure s'il est connu, sinon celui de tout le trou ; puis
  // chaque période est ramenée à son propre écart d'index, pour que les deux totaux tombent juste.
  const global = total > 0 ? dHp / total : 1;
  const ajuster = (v: number[], cible: number): number[] | null => {
    const s = v.reduce((a, b) => a + b, 0);
    if (s <= 0) return cible > 0 ? null : v.map(() => 0);
    return v.map(x => (x * cible) / s);
  };
  let hp = ajuster(minutes.map((t, i) => energie[i] * (partHp.get(t) ?? global)), dHp);
  let hc = ajuster(minutes.map((t, i) => energie[i] * (1 - (partHp.get(t) ?? global))), dHc);
  if (!hp || !hc) {
    hp = energie.map(e => e * global);
    hc = energie.map(e => e * (1 - global));
  }

  // Index cumulés minute après minute ; seules les minutes retrouvées sont rendues
  const lignes: MinuteRattrapee[] = [];
  let cumHp = avant.hchp, cumHc = avant.hchc;
  minutes.forEach((t, i) => {
    const hp0 = cumHp, hc0 = cumHc;
    cumHp += hp![i];
    cumHc += hc![i];
    const va = puissance.get(t);
    if (va !== undefined) {
      lignes.push({
        ts: t, papp: Math.round(va),
        hchp0: Math.round(hp0), hchp1: Math.round(cumHp),
        hchc0: Math.round(hc0), hchc1: Math.round(cumHc),
      });
    }
  });
  return lignes;
}
