// Fenêtre « C'est quoi ? » du journal : attribuer un événement à un appareil
// (enregistré comme signature de l'appareil), en créer un au passage, ou retirer l'attribution.

import { CATEGORIES, NOMS_CATEGORIES, couleurCategorie, type Appareil, type Categorie, type Evenement, type NouvelleSignature } from '../commun/api.js';
import { appeler, pastille } from './appareils.js';

const NOUVEAU = 'nouveau';

let courant: Evenement | null = null;
let couleursPrises: (string | null)[] = [];
let apresChangement: () => void = () => {};

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Élément #${id} absent de la page`);
  return e as T;
}

/** Ouvre la fenêtre pour l'événement `e`. `description` résume l'événement (heure, puissance…). */
export async function ouvrirEtiquette(e: Evenement, description: string): Promise<void> {
  courant = e;
  const dialogue = $<HTMLDialogElement>('etiquette');
  $('etiquette-evenement').textContent = description;
  $('etiquette-erreur').textContent = '';
  const etiquette = e.etiquette;
  const confirme = etiquette && !etiquette.auto;   // attribution enregistrée (une proposition automatique se confirme)
  $('etiquette-actuelle').hidden = !confirme;
  $('etiquette-choix').hidden = !!confirme;
  $('etiquette-valider').hidden = !!confirme;
  $('etiquette-auto').hidden = !etiquette?.auto;
  $('t-etiquette').textContent = confirme ? 'Événement attribué' : etiquette?.auto ? 'Reconnu automatiquement' : 'C’est quoi ?';
  if (etiquette?.auto) {
    $('etiquette-auto-nom').replaceChildren(...(etiquette.couleur ? [pastille(etiquette.couleur)] : []), etiquette.nom);
    const n = etiquette.ressemblances ?? 1;
    $('etiquette-auto-n').textContent = `ressemble à ${n} utilisation${n > 1 ? 's' : ''} enregistrée${n > 1 ? 's' : ''}`;
  }
  if (confirme) {
    const nom = $('etiquette-nom');
    nom.replaceChildren(...(etiquette.couleur ? [pastille(etiquette.couleur)] : []), etiquette.nom);
    dialogue.showModal();
    return;
  }

  const select = $<HTMLSelectElement>('etiquette-appareil');
  select.replaceChildren();
  let appareils: Appareil[] = [];
  try {
    appareils = await appeler<Appareil[]>('/api/appareils');
    couleursPrises = appareils.map(a => a.couleur);
  } catch (err) {
    $('etiquette-erreur').textContent = (err as Error).message;
  }
  // Les appareils de puissance proche d'abord : ce sont les candidats les plus probables
  const ecart = (a: Appareil) => (a.puissance === null ? Infinity : Math.abs(a.puissance - e.puissance) / e.puissance);
  const tries = [...appareils].sort((x, y) => ecart(x) - ecart(y) || x.nom.localeCompare(y.nom, 'fr'));
  const groupes: [string, Appareil[]][] = [
    ['Puissance proche', tries.filter(a => ecart(a) <= 0.2)],
    ['Autres appareils', tries.filter(a => ecart(a) > 0.2)],
  ];
  for (const [libelle, liste] of groupes) {
    if (!liste.length) continue;
    const g = document.createElement('optgroup');
    g.label = libelle;
    for (const a of liste) g.append(new Option(a.nom, String(a.id)));
    select.append(g);
  }
  select.append(new Option('Nouvel appareil…', NOUVEAU));
  select.value = etiquette?.auto ? String(etiquette.appareil) : tries.length ? String(tries[0].id) : NOUVEAU;
  $<HTMLInputElement>('etiquette-nom-nouveau').value = '';
  $<HTMLSelectElement>('etiquette-categorie').value = 'autre';
  majNouveau();
  dialogue.showModal();
}

function majNouveau(): void {
  const valeur = $<HTMLSelectElement>('etiquette-appareil').value;
  const nouveau = valeur === NOUVEAU;
  $('etiquette-nouveau').hidden = !nouveau;
  $<HTMLInputElement>('etiquette-nom-nouveau').required = nouveau;
  // proposition automatique gardée : « Confirmer » ; autre choix : « Enregistrer »
  const auto = courant?.etiquette?.auto && valeur === String(courant.etiquette.appareil);
  $('etiquette-valider').textContent = auto ? 'Confirmer' : 'Enregistrer';
}

async function valider(): Promise<void> {
  const e = courant;
  if (!e) return;
  let id = $<HTMLSelectElement>('etiquette-appareil').value;
  if (id === NOUVEAU) {
    const categorie = $<HTMLSelectElement>('etiquette-categorie').value as Categorie;
    const a = await appeler<Appareil>('/api/appareils', 'POST', {
      nom: $<HTMLInputElement>('etiquette-nom-nouveau').value,
      categorie,
      plaque: null,
      couleur: couleurCategorie(categorie, couleursPrises),   // modifiable ensuite dans Réglages > Appareils
    });
    id = String(a.id);
  }
  const signature: NouvelleSignature = {
    debut: e.debut, fin: e.fin, puissance: e.puissance, duree: e.duree,
    cycles: e.cycles, energie: e.energie, source: 'journal',
  };
  await appeler(`/api/appareils/${id}/signatures`, 'POST', signature);
}

async function retirer(): Promise<void> {
  const s = courant?.etiquette;
  if (!s) return;
  await appeler(`/api/signatures/${s.signature}`, 'DELETE');
}

/** `rappel` est appelé après chaque changement (pour redessiner le journal). */
export function construireEtiquette(rappel: () => void): void {
  apresChangement = rappel;
  const dialogue = $<HTMLDialogElement>('etiquette');
  const categories = $<HTMLSelectElement>('etiquette-categorie');
  for (const c of CATEGORIES) categories.append(new Option(NOMS_CATEGORIES[c], c));
  $('etiquette-appareil').addEventListener('change', majNouveau);

  $<HTMLFormElement>('etiquette-form').addEventListener('submit', ev => {
    if (ev.submitter?.getAttribute('value') !== 'valider') return;   // « Fermer » : laisser la fenêtre se fermer
    ev.preventDefault();
    valider()
      .then(() => { dialogue.close(); apresChangement(); })
      .catch((err: Error) => { $('etiquette-erreur').textContent = err.message; });
  });
  $('etiquette-retirer').addEventListener('click', () => {
    retirer()
      .then(() => { dialogue.close(); apresChangement(); })
      .catch((err: Error) => { $('etiquette-erreur').textContent = err.message; });
  });
  dialogue.addEventListener('close', () => { courant = null; });
}
