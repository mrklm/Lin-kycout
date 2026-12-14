// Onglet « Logement » des réglages : nom du logement, option heures creuses, prix du contrat et seuils de puissance.
// Enregistrés sur le serveur (base de données) ; les valeurs du fichier .env servent par défaut.

import type { Logement, ReglagesLogement } from '../commun/api.js';
import { appeler } from './appareils.js';

const NOM_APPLI = 'Lin-Kycout';

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Élément #${id} absent de la page`);
  return e as T;
}

const champ = (id: string) => $<HTMLInputElement>(id);
const fr = (x: number) => x.toLocaleString('fr-FR', { maximumFractionDigits: 4 });
/** Accepte la virgule comme séparateur décimal. */
const nombre = (id: string) => Number(champ(id).value.trim().replace(',', '.'));

/** Affiche le nom du logement dans l'en-tête et l'onglet du navigateur. */
export function afficherNomLogement(nom: string): void {
  const n = $('nom-logement');
  n.textContent = nom;
  n.hidden = !nom;
  document.title = nom ? `${NOM_APPLI} · ${nom}` : NOM_APPLI;
}

/** Sans heures creuses : un seul prix du kWh, le champ « Heures creuses » disparaît. */
function majOptionHc(): void {
  const hc = champ('logement-option-hc').checked;
  $('logement-hp-libelle').textContent = hc ? 'Heures pleines (€/kWh)' : 'Prix du kWh (€/kWh)';
  $('logement-hc-ligne').hidden = !hc;
  champ('logement-hc').required = hc;
}

function remplir(l: Logement): void {
  champ('logement-nom').value = l.nom;
  champ('logement-option-hc').checked = l.heuresCreuses;
  majOptionHc();
  champ('logement-hp').value = fr(l.prix.hp);
  champ('logement-hc').value = fr(l.prix.hc);
  champ('logement-abonnement').value = fr(l.prix.abonnementMensuel);
  champ('logement-attention').value = String(l.seuils.attention);
  champ('logement-alerte').value = String(l.seuils.alerte);
}

function afficher(r: ReglagesLogement, message = ''): void {
  remplir(r.valeurs);
  const d = r.defauts;
  $('logement-defauts').textContent = r.personnalise
    ? `Valeurs par défaut (fichier .env) : option heures creuses, HP ${fr(d.prix.hp)} €/kWh, HC ${fr(d.prix.hc)} €/kWh, abonnement ${fr(d.prix.abonnementMensuel)} €/mois, seuils ${fr(d.seuils.attention)} et ${fr(d.seuils.alerte)} VA.`
    : 'Valeurs par défaut du fichier .env, tant que rien n’est enregistré ici.';
  $<HTMLButtonElement>('logement-retablir').disabled = !r.personnalise;
  $('logement-message').textContent = message;
  afficherNomLogement(r.valeurs.nom);
}

async function charger(): Promise<void> {
  afficher(await appeler<ReglagesLogement>('/api/logement'));
}

async function enregistrer(ev: SubmitEvent): Promise<void> {
  ev.preventDefault();
  const l: Logement = {
    nom: champ('logement-nom').value,
    heuresCreuses: champ('logement-option-hc').checked,
    prix: { hp: nombre('logement-hp'), hc: nombre('logement-hc'), abonnementMensuel: nombre('logement-abonnement') },
    seuils: { attention: nombre('logement-attention'), alerte: nombre('logement-alerte') },
  };
  try {
    afficher(await appeler<ReglagesLogement>('/api/logement', 'PUT', l), 'Enregistré.');
  } catch (e) {
    $('logement-message').textContent = (e as Error).message;
  }
}

async function retablir(): Promise<void> {
  if (!confirm('Revenir aux valeurs par défaut (nom effacé, prix et seuils du fichier .env) ?')) return;
  try {
    afficher(await appeler<ReglagesLogement>('/api/logement', 'DELETE'), 'Valeurs par défaut rétablies.');
  } catch (e) {
    $('logement-message').textContent = (e as Error).message;
  }
}

export function construireLogement(): void {
  $<HTMLFormElement>('form-logement').addEventListener('submit', ev => void enregistrer(ev));
  $('logement-retablir').addEventListener('click', () => void retablir());
  champ('logement-option-hc').addEventListener('change', majOptionHc);
  document.querySelector('#onglets-reglages button[data-onglet="logement"]')
    ?.addEventListener('click', () => void charger().catch((e: Error) => { $('logement-message').textContent = e.message; }));
}
