// Validation des données envoyées par le tableau de bord pour les appareils.
// Chaque fonction renvoie la donnée propre, ou un message d'erreur (chaîne).
// Fonctions pures, testées dans test/appareils.test.ts.

import { CATEGORIES, type Categorie, type Evenement, type FicheAppareil, type NouvelleSignature } from '../commun/api.ts';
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
  return { nom, categorie: v.categorie as Categorie, plaque };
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
