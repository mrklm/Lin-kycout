// Onglet « Appareils » des réglages : fiches des appareils et mode apprentissage.
// Apprentissage : on note l'heure du serveur, l'utilisateur allume puis éteint l'appareil,
// le serveur repère les marches apparues depuis ; on enregistre celle qu'il choisit
// comme signature de l'appareil.

import {
  CATEGORIES, NOMS_CATEGORIES, FAMILLES, NOMS_CLARTES, couleurCategorie,
  type Appareil, type Apprentissage, type Categorie, type Evenement, type FicheAppareil, type NouvelleSignature,
} from '../commun/api.js';

const nb0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const fDate = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const va = (x: number) => `${nb0.format(x)} VA`;

function duree(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r ? `${m} min ${String(r).padStart(2, '0')} s` : `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Élément #${id} absent de la page`);
  return e as T;
}

function creer<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  parent?.append(e);
  return e;
}

/** Appel à l'API ; en cas d'erreur, lève le message renvoyé par le serveur. */
export async function appeler<T>(adresse: string, methode = 'GET', corps?: unknown): Promise<T> {
  const r = await fetch(adresse, {
    method: methode, cache: 'no-store',
    ...(corps === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }),
  });
  const donnees = await r.json().catch(() => ({})) as T & { erreur?: string };
  if (!r.ok) throw new Error(donnees.erreur ?? `Erreur ${r.status}`);
  return donnees;
}

// ---------- État ----------

let appareils: Appareil[] = [];
let enEdition: number | null = null;   // id de l'appareil modifié, null = création
let suivi: { de: number; minuteur: number; dernier: Apprentissage | null; termine: boolean } | null = null;
let choisi = 0;                          // index de l'événement retenu

// ---------- Liste des appareils ----------

async function charger(): Promise<void> {
  appareils = await appeler<Appareil[]>('/api/appareils');
  dessinerListe();
  remplirChoixApprentissage();
}

function resume(a: Appareil): string {
  const n = a.signatures.length;
  if (!n) return 'pas encore appris';
  return `≈ ${va(a.puissance ?? 0)} · ${n} exemple${n > 1 ? 's' : ''}`;
}

function dessinerListe(): void {
  const liste = $('liste-appareils');
  $('appareils-vide').hidden = appareils.length > 0;
  const ouverts = new Set([...liste.querySelectorAll<HTMLDetailsElement>('details[open]')].map(d => d.dataset.id));
  liste.replaceChildren();
  for (const a of appareils) {
    const d = creer('details', { className: 'appareil', open: ouverts.has(String(a.id)) }, liste);
    d.dataset.id = String(a.id);
    const s = creer('summary', {}, d);
    const nom = creer('span', { className: 'nom' }, s);
    if (a.couleur) nom.append(pastille(a.couleur));
    nom.append(a.nom);
    creer('span', { className: 'doux petit', textContent: resume(a) }, s);

    const corps = creer('div', { className: 'corps' }, d);
    const infos = [NOMS_CATEGORIES[a.categorie]];
    if (a.plaque !== null) infos.push(`plaque ${nb0.format(a.plaque)} W`);
    if (a.duree !== null) infos.push(`durée typique ${duree(a.duree)}`);
    creer('p', { className: 'doux petit', textContent: infos.join(' · ') }, corps);

    if (a.signatures.length) {
      const ul = creer('ul', { className: 'signatures' }, corps);
      for (const sig of a.signatures) {
        const li = creer('li', {}, ul);
        const cycles = sig.cycles > 1 ? ` · ${sig.cycles} cycles` : '';
        creer('span', { textContent: `${fDate.format(sig.debut)} · ${va(sig.puissance)} · ${duree(sig.duree)}${cycles}` }, li);
        const b = creer('button', { type: 'button', className: 'supprimer', textContent: '✕', title: 'Supprimer cet exemple' }, li);
        b.setAttribute('aria-label', `Supprimer l'exemple du ${fDate.format(sig.debut)}`);
        b.addEventListener('click', () => void supprimerSignature(sig.id));
      }
    }

    const boutons = creer('div', { className: 'boutons' }, corps);
    creer('button', { type: 'button', className: 'bascule', textContent: 'Apprendre' }, boutons)
      .addEventListener('click', () => { $<HTMLSelectElement>('app-appareil').value = String(a.id); void commencer(); });
    creer('button', { type: 'button', className: 'bascule', textContent: 'Modifier' }, boutons)
      .addEventListener('click', () => ouvrirFiche(a));
    creer('button', { type: 'button', className: 'bascule', textContent: 'Supprimer' }, boutons)
      .addEventListener('click', () => void supprimerAppareil(a));
  }
}

async function supprimerSignature(id: number): Promise<void> {
  if (!confirm('Supprimer cet exemple ?')) return;
  await appeler(`/api/signatures/${id}`, 'DELETE').catch((e: Error) => alert(e.message));
  await charger();
}

async function supprimerAppareil(a: Appareil): Promise<void> {
  const n = a.signatures.length;
  const detail = n ? ` et ses ${n} exemple${n > 1 ? 's' : ''}` : '';
  if (!confirm(`Supprimer l'appareil « ${a.nom} »${detail} ?`)) return;
  await appeler(`/api/appareils/${a.id}`, 'DELETE').catch((e: Error) => alert(e.message));
  await charger();
}

/** Petit rond de la couleur d'un appareil, placé devant son nom. */
export function pastille(couleur: string): HTMLSpanElement {
  const p = creer('span', { className: 'pastille-appareil' });
  p.style.background = couleur;
  p.setAttribute('aria-hidden', 'true');
  return p;
}

// ---------- Fiche (création / modification) ----------

const PERSO = 'perso';
let couleurAuto = false;   // nouvel appareil : la couleur suit la catégorie tant qu'on ne l'a pas choisie

/**
 * Sélecteur : couleur du thème, nuancier (une colonne par famille, une ligne par clarté)
 * ou couleur libre (nuancier du système).
 */
function construireCouleurs(): void {
  const champ = $<HTMLFieldSetElement>('fiche-couleurs');
  const choix = (parent: HTMLElement, valeur: string, titre: string, couleur: string | null) => {
    const l = creer('label', { title: titre }, parent);
    creer('input', { type: 'radio', name: 'couleur', value: valeur }, l).setAttribute('aria-label', titre);
    const e = creer('span', { className: couleur ? 'echantillon' : 'echantillon theme' }, l);
    if (couleur) e.style.background = couleur;
    return l;
  };
  const grille = creer('div', { className: 'nuancier' }, champ);
  for (let clarte = 0; clarte < 3; clarte++) {
    for (const f of Object.values(FAMILLES)) {
      choix(grille, f.couleurs[clarte], `${f.nom} ${NOMS_CLARTES[clarte]}`, f.couleurs[clarte]);
    }
  }
  const autres = creer('div', { className: 'autres-couleurs' }, champ);
  choix(autres, '', 'Couleur du thème', null).append(' Thème');
  const l = creer('label', { title: 'Autre couleur' }, autres);
  const r = creer('input', { type: 'radio', name: 'couleur', value: PERSO }, l);
  r.setAttribute('aria-label', 'Autre couleur');
  const libre = creer('input', { type: 'color', id: 'fiche-couleur-libre', value: '#888888' }, l);
  libre.setAttribute('aria-label', 'Choisir une autre couleur');
  l.append(' Autre couleur…');
  libre.addEventListener('input', () => { r.checked = true; couleurAuto = false; });
  champ.addEventListener('change', ev => { if ((ev.target as HTMLInputElement).name === 'couleur') couleurAuto = false; });
}

function choisirCouleur(couleur: string | null): void {
  const radios = [...document.querySelectorAll<HTMLInputElement>('#fiche-couleurs input[type="radio"]')];
  const c = couleur?.toUpperCase() ?? '';
  const r = radios.find(x => x.value === c);
  if (r) { r.checked = true; return; }
  $<HTMLInputElement>('fiche-couleur-libre').value = c.toLowerCase();
  radios.find(x => x.value === PERSO)!.checked = true;
}

/** Couleur proposée pour un nouvel appareil : famille de la catégorie affichée dans la fiche. */
function proposerCouleur(): void {
  const categorie = $<HTMLSelectElement>('fiche-categorie').value as Categorie;
  choisirCouleur(couleurCategorie(categorie, appareils.map(x => x.couleur)));
}

function couleurChoisie(): string | null {
  const r = document.querySelector<HTMLInputElement>('#fiche-couleurs input[type="radio"]:checked');
  if (!r || r.value === '') return null;
  return r.value === PERSO ? $<HTMLInputElement>('fiche-couleur-libre').value.toUpperCase() : r.value;
}

function ouvrirFiche(a: Appareil | null): void {
  enEdition = a?.id ?? null;
  const f = $<HTMLFormElement>('fiche-appareil');
  $<HTMLInputElement>('fiche-nom').value = a?.nom ?? '';
  $<HTMLSelectElement>('fiche-categorie').value = a?.categorie ?? 'autre';
  $<HTMLInputElement>('fiche-plaque').value = a?.plaque === null || a === null ? '' : String(a.plaque);
  // Nouvel appareil : une nuance de la famille de sa catégorie, qui suit la catégorie choisie
  couleurAuto = a === null;
  if (a) choisirCouleur(a.couleur);
  else proposerCouleur();
  $('fiche-erreur').textContent = '';
  f.hidden = false;
  $('fiche-nom').focus();
}

function fermerFiche(): void {
  $<HTMLFormElement>('fiche-appareil').hidden = true;
  enEdition = null;
}

async function enregistrerFiche(ev: SubmitEvent): Promise<void> {
  ev.preventDefault();
  const plaque = $<HTMLInputElement>('fiche-plaque').value.trim();
  const fiche: FicheAppareil = {
    nom: $<HTMLInputElement>('fiche-nom').value,
    categorie: $<HTMLSelectElement>('fiche-categorie').value as Categorie,
    plaque: plaque === '' ? null : Number(plaque),
    couleur: couleurChoisie(),
  };
  try {
    const a = enEdition === null
      ? await appeler<Appareil>('/api/appareils', 'POST', fiche)
      : await appeler<Appareil>(`/api/appareils/${enEdition}`, 'PUT', fiche);
    fermerFiche();
    await charger();
    if (!suivi) $<HTMLSelectElement>('app-appareil').value = String(a.id);
  } catch (e) {
    $('fiche-erreur').textContent = (e as Error).message;
  }
}

// ---------- Apprentissage ----------

function remplirChoixApprentissage(): void {
  const select = $<HTMLSelectElement>('app-appareil');
  const avant = select.value;
  select.replaceChildren();
  if (!appareils.length) creer('option', { value: '', textContent: 'Créez d’abord un appareil' }, select);
  for (const a of appareils) creer('option', { value: String(a.id), textContent: a.nom }, select);
  if (appareils.some(a => String(a.id) === avant)) select.value = avant;
  $<HTMLButtonElement>('app-commencer').disabled = !appareils.length || suivi !== null;
}

const appareilChoisi = () => appareils.find(a => String(a.id) === $<HTMLSelectElement>('app-appareil').value) ?? null;

async function commencer(): Promise<void> {
  if (suivi || !appareilChoisi()) return;
  const premier = await appeler<Apprentissage>('/api/apprentissage');
  suivi = { de: premier.de, minuteur: 0, dernier: premier, termine: false };
  choisi = 0;
  $('app-choix').hidden = true;
  $('app-suivi').hidden = false;
  $<HTMLButtonElement>('app-terminer').hidden = false;
  $('t-apprentissage').textContent = `Apprentissage : ${appareilChoisi()?.nom ?? ''}`;
  dessinerSuivi();
  suivi.minuteur = window.setInterval(() => void actualiser(), 3000);
}

async function actualiser(): Promise<void> {
  if (!suivi) return;
  try {
    suivi.dernier = await appeler<Apprentissage>(`/api/apprentissage?de=${suivi.de}`);
    dessinerSuivi();
  } catch (e) {
    $('app-message').textContent = `Serveur injoignable (${(e as Error).message}).`;
  }
}

function terminer(): void {
  if (!suivi) return;
  clearInterval(suivi.minuteur);
  void actualiser().then(() => {
    if (!suivi) return;
    suivi.termine = true;
    $<HTMLButtonElement>('app-terminer').hidden = true;
    dessinerSuivi();
  });
}

function arreter(): void {
  if (suivi) clearInterval(suivi.minuteur);
  suivi = null;
  $('app-choix').hidden = false;
  $('app-suivi').hidden = true;
  $('t-apprentissage').textContent = 'Apprendre un appareil';
  $('app-message').textContent = '';
  $('app-evenements').replaceChildren();
  remplirChoixApprentissage();
}

function libelleEvenement(e: Evenement): string {
  const cycles = e.cycles > 1 ? ` · ${e.cycles} cycles` : '';
  return e.enCours
    ? `${va(e.puissance)} · allumé depuis ${duree(e.duree)} (toujours en marche)`
    : `${va(e.puissance)} · ${duree(e.duree)}${cycles} · ≈ ${nb0.format(e.energie)} Wh`;
}

function dessinerSuivi(): void {
  if (!suivi?.dernier) return;
  const d = suivi.dernier;
  $('app-papp').textContent = d.papp === null ? '– VA' : va(d.papp);
  $('app-chrono').textContent = `depuis ${duree(d.maintenant - suivi.de)}`;

  const liste = $('app-evenements');
  liste.replaceChildren();
  const evs = d.evenements;
  if (choisi >= evs.length) choisi = 0;
  evs.forEach((e, i) => {
    const li = creer('li', {}, liste);
    const l = creer('label', {}, li);
    const r = creer('input', { type: 'radio', name: 'app-evenement', checked: i === choisi }, l);
    r.addEventListener('change', () => { choisi = i; majBoutons(); });
    l.append(` ${libelleEvenement(e)}`);
  });

  let message: string;
  if (!evs.length) {
    message = suivi.termine
      ? 'Aucune marche détectée. L’appareil consomme peut-être moins de 80 VA, ou il n’a pas fonctionné assez longtemps. Vous pouvez recommencer.'
      : 'En attente… Allumez l’appareil maintenant. La marche apparaît environ 10 secondes après.';
  } else if (!suivi.termine) {
    message = 'Marche détectée. Éteignez l’appareil, attendez 10 secondes, puis cliquez sur « Terminer ».';
  } else {
    message = evs.length > 1
      ? 'Plusieurs marches détectées (un autre appareil a pu démarrer). Choisissez la bonne, puis enregistrez.'
      : 'Vérifiez la marche détectée, puis enregistrez.';
  }
  $('app-message').textContent = message;
  majBoutons();
}

function majBoutons(): void {
  const evs = suivi?.dernier?.evenements ?? [];
  $<HTMLButtonElement>('app-enregistrer').disabled = !suivi?.termine || !evs[choisi];
}

async function enregistrerSignature(): Promise<void> {
  const a = appareilChoisi(), e = suivi?.dernier?.evenements[choisi];
  if (!a || !e) return;
  const signature: NouvelleSignature = {
    debut: e.debut, fin: e.fin, puissance: e.puissance, duree: e.duree,
    cycles: e.cycles, energie: e.energie, source: 'apprentissage',
  };
  try {
    await appeler(`/api/appareils/${a.id}/signatures`, 'POST', signature);
    arreter();
    await charger();
    const details = document.querySelector<HTMLDetailsElement>(`#liste-appareils details[data-id="${a.id}"]`);
    if (details) details.open = true;
  } catch (err) {
    $('app-message').textContent = (err as Error).message;
  }
}

// ---------- Onglets des réglages ----------

function construireOnglets(): void {
  const boutons = [...document.querySelectorAll<HTMLButtonElement>('#onglets-reglages button')];
  for (const b of boutons) {
    b.addEventListener('click', () => {
      for (const autre of boutons) {
        const actif = autre === b;
        autre.setAttribute('aria-pressed', String(actif));
        $(`onglet-${autre.dataset.onglet}`).hidden = !actif;
      }
      if (b.dataset.onglet === 'appareils') void charger().catch(() => { $('appareils-vide').textContent = 'Serveur injoignable.'; });
    });
  }
}

export function construireAppareils(): void {
  construireOnglets();
  const categories = $<HTMLSelectElement>('fiche-categorie');
  for (const c of CATEGORIES) creer('option', { value: c, textContent: NOMS_CATEGORIES[c] }, categories);
  construireCouleurs();
  categories.addEventListener('change', () => { if (couleurAuto) proposerCouleur(); });
  $('app-nouveau').addEventListener('click', () => ouvrirFiche(null));
  $('fiche-annuler').addEventListener('click', fermerFiche);
  $<HTMLFormElement>('fiche-appareil').addEventListener('submit', ev => void enregistrerFiche(ev));
  $('app-commencer').addEventListener('click', () => void commencer().catch((e: Error) => alert(e.message)));
  $('app-terminer').addEventListener('click', terminer);
  $('app-annuler').addEventListener('click', arreter);
  $('app-enregistrer').addEventListener('click', () => void enregistrerSignature());
  remplirChoixApprentissage();
}
