// Vue « Répartition » : anneaux concentriques, comme un analyseur d'utilisation des disques.
// Centre : énergie de la période ; anneau 1 : catégories (plus « non attribués » et le reste) ;
// anneau 2 : appareils (ou tranches de puissance) ; anneau 3 : utilisations (ou jours).
// Un clic sur une part la place au centre ; un clic au centre remonte d'un niveau.
// Couleurs : celle de l'appareil, sinon celle de la famille de la catégorie, sinon le thème.

import type { NoeudRepartition, Repartition } from '../commun/api.js';
import { secteur } from './circulaire.js';
import { afficherInfo, el, masquerInfo, zoom } from './graphiques.js';

export interface FormatsAnneaux {
  energie: (wh: number) => string;
  heure: (t: number) => string;
  jour: (j: string) => string;       // AAAA-MM-JJ → libellé court
  periode: (r: Repartition) => string;
}

const TOUR = Math.PI * 2;
const NIVEAUX = 3;

let donnees: Repartition | null = null;
let chemin: NoeudRepartition[] = [];   // de la racine à la part affichée au centre
let formats: FormatsAnneaux | null = null;
let zone: HTMLElement | null = null;
let legende: HTMLElement | null = null;

export function nomNoeud(n: NoeudRepartition, f: FormatsAnneaux): string {
  if (n.type === 'utilisation' && n.debut !== undefined) return `Utilisation à ${f.heure(n.debut)}`;
  if (n.type === 'jour' && n.jour) return f.jour(n.jour);
  return n.nom;
}

/** Couleur d'une part : la sienne, sinon celle de l'ancêtre le plus proche qui en a une. */
function couleur(n: NoeudRepartition, ancetres: NoeudRepartition[]): string | null {
  if (n.couleur) return n.couleur;
  if (n.type === 'utilisation' || n.type === 'jour') {
    for (let i = ancetres.length - 1; i >= 0; i--) if (ancetres[i].couleur) return ancetres[i].couleur;
  }
  return null;
}

/** Classe CSS d'une part sans couleur propre. */
function classe(n: NoeudRepartition, ancetres: NoeudRepartition[]): string {
  const types = [n.type, ...ancetres.map(a => a.type)];
  if (types.includes('reste')) return 'anneau-part anneau-reste';
  if (types.includes('non-attribue')) return 'anneau-part anneau-non-attribue';
  return 'anneau-part anneau-theme';
}

function pourcent(x: number, total: number): string {
  if (total <= 0) return '–';
  const p = (x / total) * 100;
  return `${p < 1 ? p.toFixed(1).replace('.', ',') : Math.round(p)} %`;
}

function zoomer(n: NoeudRepartition, ancetres: NoeudRepartition[]): void {
  if (!n.enfants.length) return;
  chemin = [...ancetres, n];
  masquerInfo();
  redessiner();
}

function remonter(): void {
  if (chemin.length <= 1) return;
  chemin = chemin.slice(0, -1);
  masquerInfo();
  redessiner();
}

/** Affiche une nouvelle répartition ; garde le zoom si la même part existe encore. */
export function afficherRepartition(conteneur: HTMLElement, liste: HTMLElement, r: Repartition, f: FormatsAnneaux): void {
  const cles = chemin.map(n => n.cle);
  donnees = r;
  formats = f;
  zone = conteneur;
  legende = liste;
  chemin = [r.racine];
  for (const cle of cles.slice(1)) {
    const suivant = chemin[chemin.length - 1].enfants.find(e => e.cle === cle);
    if (!suivant) break;
    chemin.push(suivant);
  }
  redessiner();
}

export function redessiner(): void {
  if (!donnees || !formats || !zone || !legende) return;
  const f = formats, conteneur = zone;
  const centre = chemin[chemin.length - 1];
  const total = donnees.racine.energie;
  dessinerLegende(legende, centre, f, total);

  const W = conteneur.clientWidth, H = conteneur.clientHeight;
  if (W < 120 || H < 120) return;
  if (total <= 0) {
    const p = document.createElement('p');
    p.className = 'vide';
    p.textContent = 'Aucune consommation pour cette période.';
    conteneur.replaceChildren(p);
    return;
  }
  const cx = W / 2, cy = H / 2;
  const R = Math.min(W, H) / 2 - 6;
  // autant d'anneaux que de niveaux à montrer (3 au plus) : ils se partagent toute la place
  const profondeur = (n: NoeudRepartition): number => (n.enfants.length ? 1 + Math.max(...n.enfants.map(profondeur)) : 0);
  const niveaux = Math.max(1, Math.min(NIVEAUX, profondeur(centre)));
  const r0 = R * 0.3, largeur = (R - r0) / niveaux;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'graphique anneaux', role: 'img' });
  svg.setAttribute('aria-label', `Répartition de la consommation : ${nomNoeud(centre, f)}`);
  const textes: SVGTextElement[] = [];

  const dessiner = (n: NoeudRepartition, ancetres: NoeudRepartition[], niveau: number, a1: number, a2: number, rang: number) => {
    const r1 = r0 + (niveau - 1) * largeur, r2 = r1 + largeur;
    if (a2 - a1 > 0.003) {
      const c = couleur(n, ancetres);
      const p = el('path', { d: secteur(cx, cy, r1 + 0.5, r2 - 0.5, a1, a2), class: c ? 'anneau-part' : classe(n, ancetres) }, svg);
      if (c) p.style.fill = c;
      // anneau extérieur : alternance de clarté pour distinguer les utilisations voisines
      if (n.type === 'utilisation' || n.type === 'jour') p.style.opacity = rang % 2 ? '0.55' : '0.8';
      const parent = ancetres[ancetres.length - 1];
      const infos = [
        nomNoeud(n, f),
        `${f.energie(n.energie)} · ${pourcent(n.energie, total)} du total`,
        ...(parent && parent !== donnees!.racine ? [`${pourcent(n.energie, parent.energie)} de « ${nomNoeud(parent, f)} »`] : []),
        ...(n.enfants.length ? ['Cliquez pour détailler'] : []),
      ];
      const survol = (ev: PointerEvent) => afficherInfo(infos, ev.clientX, ev.clientY);
      p.addEventListener('pointermove', survol);
      p.addEventListener('pointerleave', masquerInfo);
      p.addEventListener('click', () => zoomer(n, ancetres));
      if (n.enfants.length) p.classList.add('cliquable');

      // nom écrit dans la part s'il y tient : le texte (horizontal) ne doit déborder
      // ni sur l'anneau voisin (sens du rayon) ni sur les parts voisines (le long de l'arc)
      const rm = (r1 + r2) / 2, am = (a1 + a2) / 2, nom = nomNoeud(n, f);
      const lt = (nom.length * 6.2 + 6) * zoom(), ht = 13 * zoom(), sin = Math.abs(Math.sin(am)), cos = Math.abs(Math.cos(am));
      const tient = lt * sin + ht * cos <= largeur - 2 && lt * cos + ht * sin <= (a2 - a1) * rm - 4;
      if (tient) {
        const t = el('text', {
          x: (cx + rm * Math.sin(am)).toFixed(1), y: (cy - rm * Math.cos(am) + 4).toFixed(1),
          class: 'anneau-texte', 'text-anchor': 'middle',
        });
        t.textContent = nom;
        textes.push(t);
      }
    }
    if (niveau >= niveaux || n.energie <= 0) return;
    let a = a1;
    n.enfants.forEach((e, i) => {
      const b = a + ((a2 - a1) * e.energie) / n.energie;
      dessiner(e, [...ancetres, n], niveau + 1, a, b, i);
      a = b;
    });
  };

  let a = 0;
  centre.enfants.forEach((e, i) => {
    const b = a + (TOUR * e.energie) / Math.max(1, centre.energie);
    dessiner(e, chemin, 1, a, b, i);
    a = b;
  });
  for (const t of textes) svg.append(t);   // par-dessus toutes les parts

  // Centre : part affichée et son énergie ; un clic remonte d'un niveau
  const rond = el('circle', { cx, cy, r: r0 - 2, class: chemin.length > 1 ? 'anneau-centre cliquable' : 'anneau-centre' }, svg);
  rond.addEventListener('click', remonter);
  const lignes = [
    { texte: chemin.length > 1 ? nomNoeud(centre, f) : f.periode(donnees), classe: 'anneau-centre-titre' },
    { texte: f.energie(centre.energie), classe: 'anneau-centre-valeur' },
    { texte: chemin.length > 1 ? `${pourcent(centre.energie, total)} · ↑ retour` : (donnees.mesure !== null ? 'mesurés au compteur' : 'estimés'), classe: 'anneau-centre-note' },
  ];
  // taille du texte central selon la place disponible
  // texte du centre : réduit si le cercle est petit, agrandi sur tablette seulement s'il y a la place
  const echelle = Math.min(zoom(), Math.max(0.6, r0 / 70));
  lignes.forEach((l, i) => {
    const t = el('text', { x: cx, y: cy + (i - 1) * 20 * echelle + 5 * echelle, class: l.classe, 'text-anchor': 'middle' }, svg);
    t.style.fontSize = `${Math.round((i === 1 ? 18 : i === 0 ? 12 : 11) * echelle)}px`;
    t.textContent = l.texte;
    t.addEventListener('click', remonter);
  });
  conteneur.replaceChildren(svg);
}

/** Liste des parts du niveau affiché, de la plus grosse à la plus petite (cliquables). */
function dessinerLegende(ul: HTMLElement, centre: NoeudRepartition, f: FormatsAnneaux, total: number): void {
  ul.replaceChildren(...centre.enfants.map(n => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'anneau-ligne';
    b.disabled = !n.enfants.length;
    const pas = document.createElement('span');
    const c = couleur(n, chemin);
    pas.className = c ? 'pastille-part' : `pastille-part ${classe(n, chemin)}`;
    if (c) pas.style.background = c;
    const nom = document.createElement('span');
    nom.className = 'anneau-ligne-nom';
    nom.textContent = nomNoeud(n, f);
    const val = document.createElement('span');
    val.className = 'doux';
    val.textContent = `${f.energie(n.energie)} · ${pourcent(n.energie, total)}`;
    b.append(pas, nom, val);
    b.addEventListener('click', () => zoomer(n, chemin));
    li.append(b);
    return li;
  }));
  const fil = document.getElementById('anneaux-fil');
  if (fil) {
    fil.replaceChildren(...chemin.flatMap((n, i) => {
      const s = document.createElement(i < chemin.length - 1 ? 'button' : 'span');
      s.textContent = i === 0 ? f.periode(donnees!) : nomNoeud(n, f);
      if (s instanceof HTMLButtonElement) {
        s.type = 'button';
        s.className = 'lien';
        s.addEventListener('click', () => { chemin = chemin.slice(0, i + 1); masquerInfo(); redessiner(); });
      }
      return i ? [document.createTextNode(' › '), s] : [s];
    }));
  }
}
