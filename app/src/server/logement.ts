// Profil du logement : nom affiché, option heures creuses, prix du contrat et seuils de puissance.
// Saisi dans le tableau de bord et conservé dans la base (jamais dans le code ni dans le dépôt).
// Les valeurs du fichier .env servent de valeurs par défaut.
// Fonctions pures, testées dans test/logement.test.ts.

import type { Logement } from '../commun/api.ts';

export const NOM_LOGEMENT_MAX = 40;
const PRIX_MAX = 10;          // €/kWh
const ABONNEMENT_MAX = 1000;  // €/mois
const SEUIL_MAX = 50_000;     // VA

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nombre = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;

/** Vérifie un profil envoyé par le tableau de bord ; renvoie le profil propre ou un message d'erreur. */
export function lireLogement(v: unknown): Logement | string {
  if (!objet(v) || !objet(v.prix) || !objet(v.seuils)) return 'Données invalides';
  const nom = typeof v.nom === 'string' ? v.nom.trim().replace(/\s+/g, ' ') : '';
  if (nom.length > NOM_LOGEMENT_MAX) return `Le nom ne doit pas dépasser ${NOM_LOGEMENT_MAX} caractères`;
  // absent (profil enregistré avant la 0.19.0) = option heures creuses
  const heuresCreuses = v.heuresCreuses ?? true;
  if (typeof heuresCreuses !== 'boolean') return 'Option heures creuses invalide';
  const { hp, abonnementMensuel } = v.prix;
  const hc = heuresCreuses ? v.prix.hc : hp;   // sans heures creuses : un seul prix, partout
  if (!nombre(hp, PRIX_MAX) || !nombre(hc, PRIX_MAX)) return `Prix du kWh invalide (0 à ${PRIX_MAX} €)`;
  if (!nombre(abonnementMensuel, ABONNEMENT_MAX)) return `Abonnement invalide (0 à ${ABONNEMENT_MAX} € par mois)`;
  const { attention, alerte } = v.seuils;
  if (!nombre(attention, SEUIL_MAX) || !nombre(alerte, SEUIL_MAX)) return `Seuil invalide (0 à ${SEUIL_MAX} VA)`;
  if (attention > alerte) return 'Le seuil d’attention doit être inférieur au seuil d’alerte';
  return {
    nom,
    heuresCreuses,
    prix: { hp, hc, abonnementMensuel },
    seuils: { attention: Math.round(attention), alerte: Math.round(alerte) },
  };
}

/** Profil enregistré (JSON) par-dessus les valeurs par défaut ; un enregistrement illisible est ignoré. */
export function fusionnerLogement(defauts: Logement, enregistre: string | null): Logement {
  if (enregistre === null) return defauts;
  try {
    const l = lireLogement(JSON.parse(enregistre));
    return typeof l === 'string' ? defauts : l;
  } catch {
    return defauts;
  }
}
