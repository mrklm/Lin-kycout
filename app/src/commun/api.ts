// Types échangés entre le serveur et le tableau de bord.

/** Une mesure brute lue sur l'ESP32. */
export interface Mesure {
  ts: number;      // horodatage (ms depuis 1970)
  papp: number;    // puissance apparente (VA)
  iinst: number;   // courant instantané (A)
  hchc: number;    // index heures creuses (Wh)
  hchp: number;    // index heures pleines (Wh)
  ptec: string;    // période tarifaire : "HC.." ou "HP.."
}

/** Consommation sur une période, en kWh et en euros TTC. */
export interface Conso {
  hp: number;
  hc: number;
  cout: number;        // € : énergie seule
  abonnement: number;  // € : part de l'abonnement pour la période (0 si non renseigné)
}

/** Prix TTC : kWh et abonnement mensuel (0 = non renseigné). */
export interface Prix {
  hp: number;
  hc: number;
  abonnementMensuel: number;
}

export interface EtatCapteur {
  url: string;
  joignable: boolean;            // l'ESP32 répond
  ticMuette: boolean;            // l'ESP32 répond mais ne reçoit plus la TIC
  derniereReponse: number | null;
  derniereErreur: string | null;
  erreursTic: number | null;     // erreurs de somme de contrôle vues par l'ESP32
  lignesOk: number | null;
}

export interface Direct {
  maintenant: number;
  mesure: Mesure | null;
  capteur: EtatCapteur;
  isousc: number | null;
  seuils: { attention: number; alerte: number };
  prix: Prix;
  aujourdhui: Conso & { partiel: boolean };
  hier: (Conso & { partiel: boolean }) | null;
  mois: Conso & { projection: number | null };
}

export interface PointPuissance {
  t: number;    // début de l'intervalle (ms)
  moy: number;  // VA
  min: number;
  max: number;
}

export type Plage = '1h' | '6h' | '24h' | '7j' | '30j';

export interface SeriePuissance {
  plage: Plage;
  pas: number;  // durée d'un point (ms)
  de: number;
  a: number;
  points: PointPuissance[];
}

/** Énergie consommée par intervalle (Wh), pour la vue circulaire. */
export interface Energie {
  pas: number;  // ms
  de: number;
  a: number;
  points: { t: number; hp: number; hc: number }[];
}

/** Appareil repéré par une marche de puissance (ou série de cycles d'un même appareil). */
export interface Evenement {
  debut: number;      // ms
  fin: number;        // ms (instant présent si en cours)
  puissance: number;  // VA, hauteur de la marche
  duree: number;      // ms de fonctionnement (somme des cycles)
  cycles: number;     // nombre de marches regroupées
  energie: number;    // Wh estimés (puissance × durée)
  enCours: boolean;
  etiquette?: Etiquette;  // appareil attribué (journal uniquement)
}

/** Appareil attribué à un événement, par une signature enregistrée au même instant. */
export interface Etiquette {
  appareil: number;
  nom: string;
  couleur: string | null;   // #RRGGBB choisie pour l'appareil, null = couleur du thème
  signature: number;
}

export interface Journal {
  jour: string;              // AAAA-MM-JJ
  debut: number;             // minuit (ms)
  fin: number;               // minuit suivant (ms)
  seuil: number;             // VA, plus petite marche détectée
  nbMesures: number;         // mesures brutes analysées dans la journée
  consoJour: number | null;  // kWh mesurés au compteur ce jour-là
  evenements: Evenement[];
}

export interface Jour extends Conso {
  jour: string;          // AAAA-MM-JJ
  partiel: boolean;      // journée incomplètement mesurée
  talon: number | null;  // puissance minimale entre 1 h et 5 h (VA)
}

export interface Mois extends Conso {
  mois: string;          // AAAA-MM
  jours: number;         // jours mesurés
  partiel: boolean;
}

export interface Profil {
  jours: number;
  heures: (number | null)[];  // puissance moyenne (VA) pour chaque heure 0..23
}

export interface Etat {
  version: string;
  demarrage: number;
  nbMesures: number;
  nbMinutes: number;
  premiere: number | null;
  tailleOctets: number;
  intervalleSecondes: number;
  retentionJours: number;
}

// ---------- Appareils (signatures apprises) ----------

export const CATEGORIES = ['chauffage', 'eau-chaude', 'cuisine', 'froid', 'lavage', 'multimedia', 'eclairage', 'autre'] as const;
export type Categorie = typeof CATEGORIES[number];
export const NOMS_CATEGORIES: Record<Categorie, string> = {
  'chauffage': 'Chauffage',
  'eau-chaude': 'Eau chaude',
  'cuisine': 'Cuisine',
  'froid': 'Froid',
  'lavage': 'Lavage',
  'multimedia': 'Multimédia',
  'eclairage': 'Éclairage',
  'autre': 'Autre',
};

/** Exemple enregistré d'un appareil : un événement qu'on lui a attribué. */
export interface Signature {
  id: number;
  appareil: number;
  debut: number;      // ms
  fin: number;        // ms
  puissance: number;  // VA
  duree: number;      // ms
  cycles: number;
  energie: number;    // Wh
  source: 'apprentissage' | 'journal';
  cree: number;       // ms
}

export interface Appareil {
  id: number;
  nom: string;
  categorie: Categorie;
  plaque: number | null;      // puissance indiquée sur la plaque (W), facultative
  couleur: string | null;     // #RRGGBB, null = couleur du thème
  cree: number;
  signatures: Signature[];    // de la plus récente à la plus ancienne
  puissance: number | null;   // VA, médiane des signatures
  duree: number | null;       // ms, médiane des signatures
}

/** Données saisies pour créer ou modifier un appareil. */
export interface FicheAppareil {
  nom: string;
  categorie: Categorie;
  plaque: number | null;
  couleur?: string | null;    // absente = couleur du thème
}

/** Couleurs proposées pour les appareils : lisibles sur fond clair comme sur fond sombre. */
export const PALETTE_APPAREILS = [
  '#E69F00', '#56B4E9', '#009E73', '#D55E00', '#CC79A7', '#0072B2',
  '#F0C808', '#8E44AD', '#2ECC71', '#E74C3C', '#16A085', '#7F8C8D',
] as const;

/** Première couleur de la palette pas encore prise par un appareil. */
export function couleurLibre(prises: (string | null)[]): string {
  const p = new Set(prises.map(c => c?.toUpperCase()));
  return PALETTE_APPAREILS.find(c => !p.has(c)) ?? PALETTE_APPAREILS[prises.length % PALETTE_APPAREILS.length];
}

/** Signature à enregistrer (un événement détecté). */
export type NouvelleSignature = Omit<Signature, 'id' | 'appareil' | 'cree'>;

/** Suivi en direct du mode apprentissage. */
export interface Apprentissage {
  de: number;           // début de l'apprentissage (ms, horloge du serveur)
  maintenant: number;
  papp: number | null;  // dernière puissance mesurée
  evenements: Evenement[];
}

/** Horaires des heures creuses déduits des changements de période (PTEC). Minutes depuis minuit, heure locale. */
export interface PlagesHc {
  plages: { debut: number | null; fin: number | null }[];  // null : borne pas encore observée
  complet: boolean;            // toutes les plages ont un début et une fin
  dureeMinutes: number | null; // durée totale des HC par jour (si complet)
  joursObserves: number;       // jours d'historique analysés
  bascules: number;            // changements de période observés
}
