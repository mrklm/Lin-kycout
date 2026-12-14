// Validation des données envoyées par le tableau de bord pour les appareils.
// Chaque fonction renvoie la donnée propre, ou un message d'erreur (chaîne).
// Fonctions pures, testées dans test/appareils.test.ts.

import { CATEGORIES, type Categorie, type Evenement, type Signature, type FicheAppareil, type NouvelleSignature } from '../commun/api.ts';
import { apparier, detecterMarches, OPTIONS_DETECTION, regrouper, type PointBrut } from './evenements.ts';

const NOM_MAX = 40;
const PUISSANCE_MAX = 20_000;   // VA ou W : bien au-delà d'un abonnement 9 kVA

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const entier = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export function lireFiche(v: unknown): FicheAppareil | string {
  if (!objet(v)) return 'Données invalides';
  const nom = typeof v.nom === 'string' ? v.nom.trim().replace(/\s+/g, ' ') : '';
  if (!nom) return 'Le nom est obligatoire';
  if (nom.length > NOM_MAX) return `Le nom ne doit pas dépasser ${NOM_MAX} caractères`;
  if (!CATEGORIES.includes(v.categorie as Categorie)) return 'Catégorie inconnue';
  const plaque = v.plaque ?? null;
  if (plaque !== null && !entier(plaque, 1, PUISSANCE_MAX)) return `Puissance de plaque invalide (1 à ${PUISSANCE_MAX} W)`;
  const couleur = v.couleur ?? null;
  if (couleur !== null && !(typeof couleur === 'string' && /^#[0-9a-f]{6}$/i.test(couleur))) return 'Couleur invalide (#RRVVBB attendu)';
  return { nom, categorie: v.categorie as Categorie, plaque, couleur: couleur?.toUpperCase() ?? null };
}

export function lireSignature(v: unknown): NouvelleSignature | string {
  if (!objet(v)) return 'Données invalides';
  const { debut, fin, puissance, duree, cycles, energie, source } = v;
  const instant = (x: unknown): x is number => entier(x, 1_000_000_000_000, 10_000_000_000_000);
  if (!instant(debut) || !instant(fin) || fin < debut) return 'Début ou fin invalide';
  if (!entier(puissance, 1, PUISSANCE_MAX)) return 'Puissance invalide';
  if (!entier(duree, 0, fin - debut + 1)) return 'Durée invalide';
  if (!entier(cycles, 1, 10_000)) return 'Nombre de cycles invalide';
  if (!entier(energie, 0, 1_000_000)) return 'Énergie invalide';
  if (source !== 'apprentissage' && source !== 'journal') return 'Source invalide';
  return { debut, fin, puissance, duree, cycles, energie, source };
}

/**
 * Événements apparus depuis le début de l'apprentissage `de`.
 * `points` couvre un peu avant `de`, pour connaître le palier de départ.
 * Les cycles d'une même puissance sont regroupés, comme dans le journal, mais seulement
 * après `de` : un usage précédent du même appareil ne doit pas absorber le nouveau.
 * Le plus puissant vient en premier : c'est en général l'appareil qu'on apprend.
 */
export function evenementsApprentissage(points: PointBrut[], de: number, maintenant: number): Evenement[] {
  const o = OPTIONS_DETECTION;
  const { marches, coupures } = detecterMarches(points, o);
  const dernier = points.length ? points[points.length - 1].ts : maintenant;
  const recents = apparier(marches, coupures, dernier, true, o).filter(e => e.debut >= de);
  return regrouper(recents, o)
    .map(e => ({ ...e, energie: Math.round(e.energie) }))
    .sort((a, b) => b.puissance - a.puissance);
}

/**
 * Attribue à chaque événement l'appareil d'une signature enregistrée au même instant
 * (début à 30 s près, puissance comparable). Une signature ne sert qu'une fois.
 */
export function etiqueter(evenements: Evenement[], signatures: (Signature & { nom: string; couleur: string | null })[]): Evenement[] {
  const libres = [...signatures];
  return evenements.map(e => {
    let meilleure = -1, ecart = Infinity;
    libres.forEach((s, i) => {
      const d = Math.abs(s.debut - e.debut);
      const proche = Math.abs(s.puissance - e.puissance) <= Math.max(OPTIONS_DETECTION.toleranceMin, OPTIONS_DETECTION.tolerance * e.puissance);
      if (d <= 30_000 && proche && d < ecart) { meilleure = i; ecart = d; }
    });
    if (meilleure < 0) return e;
    const [s] = libres.splice(meilleure, 1);
    return { ...e, etiquette: { appareil: s.appareil, nom: s.nom, couleur: s.couleur ?? null, signature: s.id } };
  });
}

export interface OptionsReconnaissance {
  puissanceMin: number;  // VA : en dessous, pas de reconnaissance (réfrigérateur, éclairage, box… se ressemblent tous)
  tolerance: number;     // part (0..1) d'écart de puissance admis avec une utilisation enregistrée
  toleranceMin: number;  // VA : écart toujours admis
  rapportDuree: number;  // un rapport de durées de cette valeur compte autant que l'écart de puissance maximal
  ecartMax: number;      // au-delà, l'événement ne ressemble pas à l'utilisation
  marge: number;         // écart minimal avec le deuxième appareil le plus proche (sinon : doute, pas de proposition)
}

export const OPTIONS_RECONNAISSANCE: OptionsReconnaissance = {
  puissanceMin: 250,
  tolerance: 0.15,
  toleranceMin: 60,
  rapportDuree: 3,
  ecartMax: 1.2,
  marge: 0.4,
};

/**
 * Écart entre un événement et une utilisation enregistrée (0 = identiques), null si la puissance diffère trop.
 * Compte la puissance, la durée (en rapport : 2 min contre 4 min pèse comme 20 min contre 40 min)
 * et le type de fonctionnement (cycles répétés ou non).
 */
export function ecartUtilisation(e: Evenement, s: Signature, o: OptionsReconnaissance = OPTIONS_RECONNAISSANCE): number | null {
  const ecartPuissance = Math.abs(e.puissance - s.puissance) / Math.max(o.toleranceMin, o.tolerance * s.puissance);
  if (ecartPuissance > 1) return null;
  // en cours : la durée n'est pas encore connue, seul un dépassement compte
  const rapport = e.enCours && e.duree < s.duree ? 1 : Math.max(e.duree, 1) / Math.max(s.duree, 1);
  const ecartDuree = Math.abs(Math.log(rapport)) / Math.log(o.rapportDuree);
  const ecartCycles = (e.cycles > 1) !== (s.cycles > 1) ? 0.5 : 0;
  return ecartPuissance * 0.6 + ecartDuree + ecartCycles;
}

/**
 * Reconnaissance automatique : propose pour chaque événement non attribué l'appareil dont une utilisation
 * enregistrée lui ressemble le plus, si la ressemblance est nette et sans concurrence d'un autre appareil.
 * Les événements déjà attribués (signature au même instant) ne changent pas.
 */
export function reconnaitre(
  evenements: Evenement[], references: (Signature & { nom: string; couleur: string | null })[],
  o: OptionsReconnaissance = OPTIONS_RECONNAISSANCE,
): Evenement[] {
  if (!references.length) return evenements;
  return evenements.map(e => {
    if (e.etiquette || e.puissance < o.puissanceMin) return e;
    // meilleur écart par appareil
    const parAppareil = new Map<number, { ecart: number; ref: (typeof references)[number]; proches: number }>();
    for (const s of references) {
      const ecart = ecartUtilisation(e, s, o);
      if (ecart === null) continue;
      const a = parAppareil.get(s.appareil);
      const proche = ecart <= o.ecartMax ? 1 : 0;
      if (!a) parAppareil.set(s.appareil, { ecart, ref: s, proches: proche });
      else {
        a.proches += proche;
        if (ecart < a.ecart) { a.ecart = ecart; a.ref = s; }
      }
    }
    const classes = [...parAppareil.values()].sort((x, y) => x.ecart - y.ecart);
    const [premier, second] = classes;
    if (!premier || premier.ecart > o.ecartMax) return e;
    if (second && second.ecart - premier.ecart < o.marge) return e;   // deux appareils possibles : on ne tranche pas
    const r = premier.ref;
    return {
      ...e,
      etiquette: { appareil: r.appareil, nom: r.nom, couleur: r.couleur ?? null, signature: r.id, auto: true, ressemblances: premier.proches },
    };
  });
}
