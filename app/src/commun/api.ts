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
  optarif: string | null;        // option tarifaire annoncée par le compteur (BASE, HC.., …)
  derniereReponse: number | null;
  derniereErreur: string | null;
  erreursTic: number | null;     // erreurs de somme de contrôle vues par l'ESP32
  lignesOk: number | null;
  rattrapage: { quand: number; de: number; a: number; minutes: number } | null;   // dernier trou comblé avec l'historique de l'ESP32
}

/** Profil du logement (Réglages → Logement). */
export interface Logement {
  nom: string;                                  // '' = aucun nom affiché
  heuresCreuses: boolean;                       // false = prix unique (option Base) : pas d'indicateur HP / HC
  prix: Prix;
  seuils: { attention: number; alerte: number };  // VA
}

/** Réponse de GET /api/logement : valeurs utilisées et valeurs par défaut (fichier .env). */
export interface ReglagesLogement {
  valeurs: Logement;
  defauts: Logement;
  personnalise: boolean;   // false = valeurs par défaut
}

export interface Direct {
  maintenant: number;
  logement: string;   // nom du logement, '' si aucun
  heuresCreuses: boolean;   // option heures creuses du contrat (Réglages → Logement)
  mesure: Mesure | null;
  capteur: EtatCapteur;
  isousc: number | null;
  seuils: { attention: number; alerte: number };
  prix: Prix;
  aujourdhui: Conso & { partiel: boolean };
  hier: (Conso & { partiel: boolean }) | null;
  mois: Conso & { projection: number | null };
  hierMemeHeure: (Conso & { partiel: boolean }) | null;  // hier, de minuit à la même heure qu'aujourd'hui
  pic: { va: number; ts: number } | null;                // puissance maximale du jour (VA, minute)
  talon: { va: number; jour: string } | null;            // dernier talon de nuit mesuré (VA)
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

/**
 * Appareil attribué à un événement : par une signature enregistrée au même instant,
 * ou reconnu automatiquement (`auto`) parce qu'il ressemble aux utilisations déjà attribuées.
 */
export interface Etiquette {
  appareil: number;
  nom: string;
  couleur: string | null;   // #RRGGBB choisie pour l'appareil, null = couleur du thème
  signature: number;        // signature enregistrée ; si `auto`, la plus ressemblante
  auto?: boolean;           // reconnu automatiquement, à confirmer
  ressemblances?: number;   // si `auto` : nombre d'utilisations enregistrées qui lui ressemblent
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

/** Part de la vue en anneaux : énergie (Wh) et sous-parts, du centre vers l'extérieur. */
export interface NoeudRepartition {
  cle: string;
  nom: string;   // vide pour une utilisation (l'heure de début sert de nom)
  type: 'racine' | 'categorie' | 'appareil' | 'utilisation' | 'jour' | 'non-attribue' | 'tranche' | 'reste';
  energie: number;          // Wh
  couleur: string | null;   // null = couleur du thème
  debut?: number;           // utilisation : début (ms)
  jour?: string;            // jour : AAAA-MM-JJ
  enfants: NoeudRepartition[];
}

export interface Repartition {
  de: string;              // premier jour (AAAA-MM-JJ)
  a: string;               // dernier jour
  jours: number;
  mesure: number | null;   // Wh mesurés au compteur sur la période
  racine: NoeudRepartition;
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

/**
 * Nuancier des appareils : 12 familles de teintes × 3 clartés (claire, moyenne, foncée),
 * calculées en OKLCH (même vivacité pour toutes). La clarté moyenne se lit sur fond clair
 * comme sur fond sombre ; la claire convient mieux aux thèmes sombres, la foncée aux clairs.
 */
export const FAMILLES = {
  rouge:     { nom: 'Rouge',     couleurs: ['#FFABA1', '#EA6B60', '#BA3E38'] },
  orange:    { nom: 'Orange',    couleurs: ['#FCB17C', '#E1791B', '#A65609'] },
  jaune:     { nom: 'Jaune',     couleurs: ['#E5C226', '#B3960D', '#826D0F'] },
  anis:      { nom: 'Anis',      couleurs: ['#ADD658', '#82A821', '#5D7B0F'] },
  vert:      { nom: 'Vert',      couleurs: ['#6DE18B', '#3BB360', '#0E853D'] },
  turquoise: { nom: 'Turquoise', couleurs: ['#21E2C8', '#1FB09B', '#0B8071'] },
  cyan:      { nom: 'Cyan',      couleurs: ['#05DBFE', '#12AAC5', '#137C90'] },
  bleu:      { nom: 'Bleu',      couleurs: ['#9CC7FF', '#4C99F8', '#1D6EC9'] },
  indigo:    { nom: 'Indigo',    couleurs: ['#B8BEFF', '#878AF8', '#5F5FC8'] },
  violet:    { nom: 'Violet',    couleurs: ['#D5B2FF', '#B07BE6', '#8551B8'] },
  magenta:   { nom: 'Magenta',   couleurs: ['#FD9FE9', '#D36EBF', '#A44393'] },
  rose:      { nom: 'Rose',      couleurs: ['#FDA7C1', '#E46894', '#B43C6B'] },
} as const satisfies Record<string, { nom: string; couleurs: readonly [string, string, string] }>;
export type Famille = keyof typeof FAMILLES;
export const NOMS_CLARTES = ['clair', 'moyen', 'foncé'] as const;

/** Famille proposée d'office pour un nouvel appareil, selon sa catégorie. */
export const FAMILLE_CATEGORIE: Record<Categorie, Famille> = {
  'chauffage': 'orange',
  'eau-chaude': 'bleu',
  'cuisine': 'rouge',
  'froid': 'cyan',
  'lavage': 'violet',
  'multimedia': 'indigo',
  'eclairage': 'jaune',
  'autre': 'vert',
};

/**
 * Couleur proposée pour un nouvel appareil de la catégorie `c` : une nuance de sa famille
 * pas encore prise (moyenne, puis foncée, puis claire) ; si les trois le sont, on recommence.
 */
export function couleurCategorie(c: Categorie, prises: (string | null)[]): string {
  const [claire, moyenne, foncee] = FAMILLES[FAMILLE_CATEGORIE[c]].couleurs;
  const ordre = [moyenne, foncee, claire];
  const p = prises.map(x => x?.toUpperCase());
  const libre = ordre.find(x => !p.includes(x));
  if (libre) return libre;
  return ordre[p.filter(x => x !== undefined && ordre.includes(x as typeof moyenne)).length % 3];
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
