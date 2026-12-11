// Calculs de consommation à partir des index du compteur (fonctions pures, testées).

import type { Conso, Jour, Mois, Prix } from '../commun/api.ts';
import type { LigneJour } from './base.ts';
import { ajouterJours, joursDansMois } from './temps.ts';

export type { Prix };

const arrondi = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

export function cout(hp: number, hc: number, prix: Prix): number {
  return arrondi(hp * prix.hp + hc * prix.hc, 2);
}

/** Part de l'abonnement pour un jour (€) : abonnement mensuel × 12 / 365. */
export function abonnementJour(prix: Prix): number {
  return (prix.abonnementMensuel * 12) / 365;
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
    return { jour: l.jour, hp, hc, cout: cout(hp, hc, prix), abonnement: arrondi(abonnementJour(prix), 4), partiel: l.nb < attendu * 0.95 };
  });
}

/** Index extrêmes d'un intervalle de temps. */
export interface LigneIntervalle { t: number; c0: number; c1: number; p0: number; p1: number }

/**
 * Énergie (Wh) consommée dans chaque intervalle de `pas` ms : du premier index de
 * l'intervalle au premier index de l'intervalle suivant s'il est mesuré, sinon
 * jusqu'à son dernier index.
 */
export function energieParIntervalle(lignes: LigneIntervalle[], pas: number): { t: number; hp: number; hc: number }[] {
  return lignes.map((l, i) => {
    const suivant = lignes[i + 1];
    const lie = suivant !== undefined && suivant.t === l.t + pas;
    return { t: l.t, hc: (lie ? suivant.c0 : l.c1) - l.c0, hp: (lie ? suivant.p0 : l.p1) - l.p0 };
  });
}

export function total(jours: Conso[], prix: Prix): Conso {
  const hp = arrondi(jours.reduce((s, j) => s + j.hp, 0));
  const hc = arrondi(jours.reduce((s, j) => s + j.hc, 0));
  const abonnement = arrondi(jours.reduce((s, j) => s + j.abonnement, 0), 2);
  return { hp, hc, cout: cout(hp, hc, prix), abonnement };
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
