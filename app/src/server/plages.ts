// Horaires des heures creuses, déduits de l'historique de PTEC (période tarifaire envoyée
// par le compteur) : chaque passage HP → HC ouvre une plage, chaque passage HC → HP la ferme.
// Les passages de plusieurs jours sont regroupés par heure de la journée.
// Fonctions pures, testées dans test/plages.test.ts.

import type { PlagesHc } from '../commun/api.ts';
import { partiesLocales } from './temps.ts';

export interface Bascule {
  ts: number;            // première mesure dans la nouvelle période (ms)
  vers: 'HC' | 'HP';
}

const JOUR = 1440;       // minutes
const REGROUPEMENT = 10; // minutes : deux passages plus proches sont le même horaire

interface Groupe { minute: number; n: number }

/** Regroupe des minutes de la journée proches les unes des autres ; renvoie la médiane de chaque groupe. */
function regrouper(minutes: number[]): Groupe[] {
  const t = [...minutes].sort((a, b) => a - b);
  const groupes: number[][] = [];
  for (const m of t) {
    const dernier = groupes[groupes.length - 1];
    if (dernier && m - dernier[dernier.length - 1] <= REGROUPEMENT) dernier.push(m);
    else groupes.push([m]);
  }
  // Un groupe juste avant minuit et un juste après sont le même horaire
  if (groupes.length > 1) {
    const premier = groupes[0], dernier = groupes[groupes.length - 1];
    if (premier[0] + JOUR - dernier[dernier.length - 1] <= REGROUPEMENT) {
      groupes.pop();
      groupes[0] = [...dernier.map(m => m - JOUR), ...premier];
    }
  }
  return groupes.map(g => ({ minute: (g[g.length >> 1] + JOUR) % JOUR, n: g.length }));
}

/** Médiane du groupe le plus proche de `m` (écart circulaire), ou `m` s'il n'y en a pas. */
function representant(m: number, groupes: Groupe[]): number {
  let meilleur = m, ecart = Infinity;
  for (const g of groupes) {
    const d = Math.min(Math.abs(g.minute - m), JOUR - Math.abs(g.minute - m));
    if (d <= REGROUPEMENT && d < ecart) { meilleur = g.minute; ecart = d; }
  }
  return meilleur;
}

/**
 * Plages HC à partir des bascules observées. Une plage est un passage en HC suivi, dans le
 * temps, du passage en HP qui vient juste après. Une plage dont on n'a vu que le début
 * (ou que la fin) est rendue avec l'autre borne à null.
 */
export function deduirePlages(bascules: Bascule[], fuseau: string, joursObserves: number): PlagesHc {
  const minuteDe = (ts: number) => { const p = partiesLocales(ts, fuseau); return p.heure * 60 + p.minute; };
  const chrono = [...bascules].sort((a, b) => a.ts - b.ts);

  // Intervalles réellement observés, dans l'ordre du temps
  const observes: { debut: number | null; fin: number | null }[] = [];
  chrono.forEach((b, i) => {
    const suivant = chrono[i + 1], precedent = chrono[i - 1];
    if (b.vers === 'HC') {
      const ferme = suivant?.vers === 'HP' && suivant.ts - b.ts < 24 * 3_600_000;
      observes.push({ debut: minuteDe(b.ts), fin: ferme ? minuteDe(suivant.ts) : null });
    } else if (!precedent || precedent.vers !== 'HC' || b.ts - precedent.ts >= 24 * 3_600_000) {
      observes.push({ debut: null, fin: minuteDe(b.ts) });
    }
  });

  // Les horaires de plusieurs jours sont regroupés à 10 minutes près
  const groupesDebut = regrouper(observes.flatMap(o => (o.debut === null ? [] : [o.debut])));
  const groupesFin = regrouper(observes.flatMap(o => (o.fin === null ? [] : [o.fin])));
  const cle = (p: { debut: number | null; fin: number | null }) => `${p.debut}-${p.fin}`;
  const uniques = new Map<string, { debut: number | null; fin: number | null }>();
  for (const o of observes) {
    const p = {
      debut: o.debut === null ? null : representant(o.debut, groupesDebut),
      fin: o.fin === null ? null : representant(o.fin, groupesFin),
    };
    uniques.set(cle(p), p);
  }
  const completes = [...uniques.values()].filter(p => p.debut !== null && p.fin !== null);
  const plages = [...uniques.values()].filter(p =>
    (p.debut !== null && p.fin !== null)
    || (p.fin === null && !completes.some(c => c.debut === p.debut))
    || (p.debut === null && !completes.some(c => c.fin === p.fin)));
  plages.sort((a, b) => (a.debut ?? a.fin ?? 0) - (b.debut ?? b.fin ?? 0));

  const complet = plages.length > 0 && plages.every(p => p.debut !== null && p.fin !== null);
  const duree = complet
    ? plages.reduce((s, p) => s + (((p.fin as number) - (p.debut as number) + JOUR) % JOUR), 0)
    : null;
  return { plages, complet, dureeMinutes: duree, joursObserves, bascules: bascules.length };
}
