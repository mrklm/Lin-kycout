// Calculs de consommation à partir des index du compteur (fonctions pures, testées).

import type { Conso, Jour, Mois } from '../commun/api.ts';
import type { LigneJour } from './base.ts';
import { ajouterJours, joursDansMois } from './temps.ts';

export interface Prix { hp: number; hc: number }

const arrondi = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

export function cout(hp: number, hc: number, prix: Prix): number {
  return arrondi(hp * prix.hp + hc * prix.hc, 2);
}

/**
 * Consommation de chaque jour (kWh). Les index ne font qu'augmenter : la conso d'un
 * jour va de son premier index au premier index du lendemain, si le lendemain est
 * mesuré (rien n'est perdu entre 23 h 59 et minuit), sinon jusqu'à son dernier index.
 *
 * `aujourdhui` : jour en cours et minutes écoulées depuis minuit, pour savoir
 * s'il a été mesuré depuis minuit.
 */
export function consoParJour(
  lignes: LigneJour[], prix: Prix, aujourdhui: { jour: string; minutes: number },
): Omit<Jour, 'talon'>[] {
  return lignes.map((l, i) => {
    const suivant = lignes[i + 1];
    const lie = suivant !== undefined && suivant.jour === ajouterJours(l.jour, 1);
    const hc = arrondi(((lie ? suivant.c0 : l.c1) - l.c0) / 1000);
    const hp = arrondi(((lie ? suivant.p0 : l.p1) - l.p0) / 1000);
    const attendu = l.jour === aujourdhui.jour ? aujourdhui.minutes : 1440;
    return { jour: l.jour, hp, hc, cout: cout(hp, hc, prix), partiel: l.nb < attendu * 0.95 };
  });
}

export function total(jours: Conso[], prix: Prix): Conso {
  const hp = arrondi(jours.reduce((s, j) => s + j.hp, 0));
  const hc = arrondi(jours.reduce((s, j) => s + j.hc, 0));
  return { hp, hc, cout: cout(hp, hc, prix) };
}

export function parMois(jours: Omit<Jour, 'talon'>[], prix: Prix): Mois[] {
  const groupes = new Map<string, Omit<Jour, 'talon'>[]>();
  for (const j of jours) {
    const m = j.jour.slice(0, 7);
    groupes.set(m, [...(groupes.get(m) ?? []), j]);
  }
  return [...groupes].map(([mois, js]) => ({
    mois, ...total(js, prix), jours: js.length,
    partiel: js.length < joursDansMois(mois) || js.some(j => j.partiel),
  }));
}
