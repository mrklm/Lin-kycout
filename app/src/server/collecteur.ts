// Interroge l'ESP32 (GET /json) à intervalle régulier et enregistre chaque mesure.
// Option Base : le firmware (0.20.0 et suivants) range l'index BASE dans `hchp`, `hchc` vaut 0
// et la période est « TH.. » (toutes heures) ; tout est alors compté en heures pleines.

import type { EtatCapteur, Mesure } from '../commun/api.ts';
import type { Base } from './base.ts';
import { lireHisto, reconstituer } from './rattrapage.ts';

/** Au-delà de cet âge (s), les valeurs de l'ESP32 sont considérées comme périmées. */
const AGE_MAX_S = 15;
/** Trou de collecte à partir duquel on tente un rattrapage avec l'historique de l'ESP32 (ms). */
const TROU_MIN = 90_000;
/** Au-delà, l'ESP32 n'a plus rien (il garde 24 h de quarts d'heure). */
const TROU_MAX = 24 * 3_600_000;

export interface LectureEsp {
  papp: number; iinst: number; hchc: number; hchp: number; ptec: string;
  isousc: number | null;
  optarif: string | null;   // option tarifaire annoncée par le compteur (BASE, HC.., …) ; absente des anciens firmwares
  age: number;
  erreurs: number | null;
  lignesOk: number | null;
}

const entier = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null;

/**
 * Valide la réponse JSON de l'ESP32. Renvoie null si une valeur essentielle manque
 * (l'ESP32 envoie -1 tant qu'il n'a pas reçu l'étiquette correspondante).
 */
export function lireReponseEsp(json: unknown): LectureEsp | null {
  if (typeof json !== 'object' || json === null) return null;
  const o = json as Record<string, unknown>;
  const papp = entier(o.papp), iinst = entier(o.iinst), hchc = entier(o.hchc), hchp = entier(o.hchp);
  const ptec = typeof o.ptec === 'string' ? o.ptec.trim() : '';
  if (papp === null || iinst === null || hchc === null || hchp === null) return null;
  if (papp < 0 || iinst < 0 || hchc < 0 || hchp < 0 || hchc + hchp <= 0 || !/^(H[CP]|TH)/.test(ptec)) return null;
  const isousc = entier(o.isousc);
  const optarif = typeof o.optarif === 'string' && o.optarif.trim() ? o.optarif.trim() : null;
  return {
    papp, iinst, hchc, hchp,
    ptec: ptec.startsWith('TH') ? 'HP..' : ptec,   // option Base : tout en heures pleines
    isousc: isousc !== null && isousc > 0 ? isousc : null,
    optarif,
    age: entier(o.age_s) ?? 0,
    erreurs: entier(o.erreurs),
    lignesOk: entier(o.lignes_ok),
  };
}

export class Collecteur {
  readonly etat: EtatCapteur;
  isousc: number | null = null;
  derniere: Mesure | null = null;
  private base: Base;
  private intervalleMs: number;
  private minuteur: NodeJS.Timeout | null = null;
  private actif = false;

  constructor(base: Base, url: string, intervalleMs: number) {
    this.base = base;
    this.intervalleMs = intervalleMs;
    this.etat = {
      url, joignable: false, ticMuette: false, optarif: null,
      derniereReponse: null, derniereErreur: null, erreursTic: null, lignesOk: null, rattrapage: null,
    };
    this.derniere = base.derniere();
  }

  demarrer(): void {
    this.actif = true;
    void this.tour();
  }

  arreter(): void {
    this.actif = false;
    if (this.minuteur) clearTimeout(this.minuteur);
  }

  private async tour(): Promise<void> {
    const debut = Date.now();
    await this.interroger();
    if (this.actif) {
      const attente = Math.max(200, this.intervalleMs - (Date.now() - debut));
      this.minuteur = setTimeout(() => void this.tour(), attente);
    }
  }

  async interroger(): Promise<void> {
    let json: unknown;
    try {
      const rep = await fetch(`${this.etat.url}/json`, { signal: AbortSignal.timeout(4000) });
      if (!rep.ok) throw new Error(`réponse HTTP ${rep.status}`);
      json = await rep.json();
    } catch (e) {
      if (this.etat.joignable || this.etat.derniereErreur === null) {
        console.warn(`ESP32 injoignable (${this.etat.url}) : ${(e as Error).message}`);
      }
      this.etat.joignable = false;
      this.etat.derniereErreur = (e as Error).message;
      return;
    }

    const maintenant = Date.now();
    if (!this.etat.joignable) console.log(`ESP32 joignable (${this.etat.url})`);
    this.etat.joignable = true;
    this.etat.derniereErreur = null;
    this.etat.derniereReponse = maintenant;

    const l = lireReponseEsp(json);
    const o = json as Record<string, unknown>;
    this.etat.erreursTic = entier(o?.erreurs);
    this.etat.lignesOk = entier(o?.lignes_ok);
    if (!l || l.age > AGE_MAX_S) {
      this.etat.ticMuette = true;
      return;
    }
    this.etat.ticMuette = false;
    if (l.isousc) this.isousc = l.isousc;
    if (l.optarif) this.etat.optarif = l.optarif;

    const mesure: Mesure = {
      ts: maintenant - l.age * 1000,
      papp: l.papp, iinst: l.iinst, hchc: l.hchc, hchp: l.hchp, ptec: l.ptec,
    };
    // Index en recul : lecture aberrante, on l'ignore
    if (this.derniere && (mesure.hchc < this.derniere.hchc || mesure.hchp < this.derniere.hchp)) return;
    const avant = this.derniere;
    this.base.ajouter(mesure);
    this.derniere = mesure;
    if (avant && mesure.ts - avant.ts >= TROU_MIN && mesure.ts - avant.ts <= TROU_MAX) {
      await this.rattraper(avant, mesure).catch(e => console.warn(`Rattrapage impossible : ${(e as Error).message}`));
    }
  }

  /** Comble le trou entre deux mesures avec l'historique de l'ESP32 (GET /histo). */
  private async rattraper(avant: Mesure, apres: Mesure): Promise<void> {
    const rep = await fetch(`${this.etat.url}/histo`, { signal: AbortSignal.timeout(4000) });
    if (!rep.ok) throw new Error(`réponse HTTP ${rep.status}`);
    const histo = lireHisto(await rep.json());
    if (!histo) throw new Error('historique illisible');
    const lignes = reconstituer(avant, apres, histo, Date.now());
    const ajoutees = this.base.ajouterMinutesRattrapees(lignes, Math.max(1, Math.round(60_000 / this.intervalleMs)));
    const duree = Math.round((apres.ts - avant.ts) / 60_000);
    console.log(`Trou de collecte de ${duree} min : ${ajoutees} minute(s) retrouvée(s) dans l'historique de l'ESP32`);
    this.etat.rattrapage = { quand: Date.now(), de: avant.ts, a: apres.ts, minutes: ajoutees };
  }
}
