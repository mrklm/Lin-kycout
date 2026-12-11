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
  cout: number;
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
  prix: { hp: number; hc: number };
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
