// Point d'entrée : base de données + collecte auprès de l'ESP32 + serveur web.

import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Base } from './base.ts';
import { Collecteur } from './collecteur.ts';
import { lireConfig } from './config.ts';
import { creerServeur } from './serveur.ts';

const config = lireConfig();
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

mkdirSync(config.dossierDonnees, { recursive: true });
const base = new Base(path.join(config.dossierDonnees, 'linky.db'), config.fuseau);
const collecteur = new Collecteur(base, config.linkyUrl, config.intervalleMs);
const serveur = creerServeur({ config, base, collecteur, version, demarrage: Date.now() });

console.log(`Linky La Musse ${version}`);
console.log(`Capteur : ${config.linkyUrl}/json toutes les ${config.intervalleMs / 1000} s`);
console.log(`Données : ${config.dossierDonnees}`);

collecteur.demarrer();
serveur.listen(config.port, () => console.log(`Tableau de bord : port ${config.port}${process.env.PORT_HOTE ? ` (port ${process.env.PORT_HOTE} sur l'hôte)` : ''}`));

// Purge quotidienne des mesures brutes, si une durée de conservation est fixée
function purger(): void {
  if (config.retentionJours <= 0) return;
  const n = base.purger(Date.now() - config.retentionJours * 86_400_000);
  if (n > 0) console.log(`Purge : ${n} mesures brutes supprimées`);
}
purger();
const minuteurPurge = setInterval(purger, 6 * 3_600_000);

function arreter(signal: string): void {
  console.log(`${signal} reçu, arrêt propre`);
  collecteur.arreter();
  clearInterval(minuteurPurge);
  serveur.close();
  base.fermer();
  process.exit(0);
}
process.on('SIGTERM', () => arreter('SIGTERM'));
process.on('SIGINT', () => arreter('SIGINT'));
