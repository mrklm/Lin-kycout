// Réglages lus dans les variables d'environnement (fichier .env avec Docker).

import path from 'node:path';

export interface Config {
  linkyUrl: string;
  intervalleMs: number;
  port: number;
  dossierDonnees: string;
  fuseau: string;
  prix: { hp: number; hc: number; abonnementMensuel: number };
  seuils: { attention: number; alerte: number };
  retentionJours: number;
}

function nombre(nom: string, defaut: number): number {
  const brut = process.env[nom];
  if (brut === undefined || brut.trim() === '') return defaut;
  const n = Number(brut.replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Variable ${nom} invalide : « ${brut} » (nombre positif attendu)`);
  }
  return n;
}

export function lireConfig(): Config {
  return {
    linkyUrl: (process.env.LINKY_URL ?? 'http://192.168.1.181').replace(/\/+$/, ''),
    intervalleMs: Math.max(1, nombre('INTERVALLE_SECONDES', 5)) * 1000,
    port: nombre('PORT', 8080),
    dossierDonnees: path.resolve(process.env.DOSSIER_DONNEES ?? 'data'),
    fuseau: process.env.FUSEAU ?? 'Europe/Paris',
    prix: { hp: nombre('PRIX_HP', 0.2142), hc: nombre('PRIX_HC', 0.1589), abonnementMensuel: nombre('ABONNEMENT_MENSUEL', 19.88) },
    seuils: { attention: nombre('SEUIL_ATTENTION', 4500), alerte: nombre('SEUIL_ALERTE', 7000) },
    retentionJours: nombre('RETENTION_BRUT_JOURS', 0),
  };
}
