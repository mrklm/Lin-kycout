// Vue « Journal des événements » : frise de la journée (un couloir par appareil) et liste des événements.
// Couleurs : celles du thème (classes CSS), sauf pour un appareil qui a sa propre couleur.

import type { Evenement, Journal } from '../commun/api.js';
import { afficherInfo, el, masquerInfo, zoom } from './graphiques.js';

export interface FormatsJournal {
  heure: (t: number) => string;
  duree: (ms: number) => string;
  va: (x: number) => string;
  energie: (wh: number) => string;
}

export function infosEvenement(e: Evenement, f: FormatsJournal): string[] {
  return [
    `${f.heure(e.debut)} → ${e.enCours ? 'en cours' : f.heure(e.fin)}${e.etiquette ? ` · ${e.etiquette.nom}${e.etiquette.auto ? ' ?' : ''}` : ''}`,
    ...(e.etiquette?.auto ? ['Reconnu automatiquement, à confirmer'] : []),
    `Puissance : ${f.va(e.puissance)}`,
    `Fonctionnement : ${f.duree(e.duree)}${e.cycles > 1 ? ` en ${e.cycles} cycles` : ''}`,
    `Énergie : ≈ ${f.energie(e.energie)}`,
  ];
}

const TRANCHES: { max: number; nom: string }[] = [
  { max: 300, nom: '< 300 VA' },
  { max: 1000, nom: '300 – 1 000 VA' },
  { max: 2000, nom: '1 000 – 2 000 VA' },
  { max: Infinity, nom: '≥ 2 000 VA' },
];

interface Couloir {
  cle: string;
  nom: string;
  couleur: string | null;   // null : couleur du thème (appareil) ou gris (non attribué)
  attribue: boolean;
  energie: number;
  evenements: Evenement[];
}

/** Un couloir par appareil (du plus consommateur au moins), puis les non attribués par tranche de puissance. */
export function couloirs(evenements: Evenement[]): Couloir[] {
  const appareils = new Map<string, Couloir>(), tranches = new Map<number, Couloir>();
  for (const e of evenements) {
    let c: Couloir | undefined;
    if (e.etiquette) {
      const cle = `a${e.etiquette.appareil}`;
      c = appareils.get(cle);
      if (!c) {
        c = { cle, nom: e.etiquette.nom, couleur: e.etiquette.couleur, attribue: true, energie: 0, evenements: [] };
        appareils.set(cle, c);
      }
    } else {
      const t = TRANCHES.findIndex(x => e.puissance < x.max);
      c = tranches.get(t);
      if (!c) {
        c = { cle: `t${t}`, nom: TRANCHES[t].nom, couleur: null, attribue: false, energie: 0, evenements: [] };
        tranches.set(t, c);
      }
    }
    c.energie += e.energie;
    c.evenements.push(e);
  }
  return [
    ...[...appareils.values()].sort((a, b) => b.energie - a.energie),
    ...[...tranches.entries()].sort((a, b) => b[0] - a[0]).map(([, c]) => c),
  ];
}

/**
 * Frise en couloirs : une ligne par appareil (puis les non attribués par tranche de puissance),
 * chaque utilisation est une barre placée à son heure, de la longueur de sa durée.
 */
export function dessinerFrise(
  conteneur: HTMLElement, j: Journal, evenements: Evenement[], f: FormatsJournal, choisir: (e: Evenement) => void,
): void {
  const lignes = couloirs(evenements);
  const z = zoom();
  // hauteur de la frise : 24 px par couloir, sans dépasser 60 % de la carte (la liste garde sa place)
  const carte = conteneur.parentElement;
  const voulue = Math.max(120, 4 + 20 * z + Math.max(1, lignes.length) * 24 * z);
  const plafond = carte && carte.clientHeight > 300 ? carte.clientHeight * 0.6 : 420;
  const cible = `${Math.round(Math.min(voulue, plafond))}px`;
  if (conteneur.style.height !== cible) {
    conteneur.style.height = cible;
    conteneur.style.flexBasis = cible;
  }
  const W = conteneur.clientWidth, H = conteneur.clientHeight;
  if (W < 60 || H < 60) return;
  if (!evenements.length) {
    const p = document.createElement('p');
    p.className = 'vide';
    p.textContent = j.nbMesures === 0
      ? 'Aucune mesure brute pour ce jour.'
      : 'Aucun appareil repéré pour ce jour avec ce filtre.';
    conteneur.replaceChildren(p);
    return;
  }
  const mh = 4, mb = 20 * z, md = 8;
  // hauteur d'un couloir : ce que permet la place, entre 16 et 30 px ; au-delà, la zone défile
  const hauteur = Math.max(16 * z, Math.min(30 * z, (H - mh - mb) / lignes.length));
  const HT = Math.max(H, mh + lignes.length * hauteur + mb);
  // colonne des noms : selon le plus long, sans dépasser le quart de la largeur
  const maxCar = Math.max(...lignes.map(l => l.nom.length));
  const mg = Math.min(Math.max(70 * z, (maxCar * 6.6 + 18) * z), W * 0.28);
  const carMax = Math.floor((mg / z - 18) / 6.6);
  const larg = W - mg - md;
  const x = (t: number) => mg + ((Math.min(Math.max(t, j.debut), j.fin) - j.debut) / (j.fin - j.debut)) * larg;

  const svg = el('svg', { viewBox: `0 0 ${W} ${HT}`, width: W, height: HT, class: 'graphique frise-couloirs', role: 'img' });
  svg.setAttribute('aria-label', `Frise de la journée : ${lignes.length} lignes, un appareil par ligne`);

  // fond alterné des couloirs, et noms
  lignes.forEach((l, i) => {
    const y0 = mh + i * hauteur;
    if (i % 2 === 0) el('rect', { x: 0, y: y0, width: W, height: hauteur, class: 'couloir-fond' }, svg);
    const t = el('text', { x: 6, y: y0 + hauteur / 2 + 4, class: l.attribue ? 'couloir-nom' : 'couloir-nom non-attribue' }, svg);
    t.textContent = l.nom.length > carMax ? `${l.nom.slice(0, Math.max(1, carMax - 1))}…` : l.nom;
    if (t.textContent !== l.nom) el('title', {}, t).textContent = l.nom;
  });
  // séparation entre appareils et non attribués
  const nbAttribues = lignes.filter(l => l.attribue).length;
  if (nbAttribues && nbAttribues < lignes.length) {
    const y = mh + nbAttribues * hauteur;
    el('line', { x1: 0, x2: W, y1: y, y2: y, class: 'axe' }, svg);
  }

  // heures
  const pasH = W < 420 ? 6 : 3;
  const bas = mh + lignes.length * hauteur;
  for (let h = 0; h <= 24; h += pasH) {
    const xh = x(j.debut + (h / 24) * (j.fin - j.debut));
    el('line', { x1: xh, x2: xh, y1: mh, y2: bas, class: 'grille' }, svg);
    const t = el('text', { x: xh, y: bas + 14 * z, class: 'graduation', 'text-anchor': h === 0 ? 'start' : h === 24 ? 'end' : 'middle' }, svg);
    t.textContent = `${h} h`;
  }
  const maintenant = Date.now();
  if (maintenant > j.debut && maintenant < j.fin) {
    el('line', { x1: x(maintenant), x2: x(maintenant), y1: mh, y2: bas, class: 'reticule' }, svg);
  }

  // utilisations
  lignes.forEach((l, i) => {
    const yc = mh + i * hauteur + hauteur / 2;
    const hb = Math.max(8, hauteur * 0.6);
    for (const e of l.evenements) {
      const x1 = x(e.debut), x2 = Math.max(x1 + 4, x(Math.min(e.fin, j.fin)));
      const g = el('g', { class: e.cycles > 1 ? 'evenement serie' : 'evenement' }, svg);
      const barre = el('rect', {
        x: x1, y: yc - hb / 2, width: x2 - x1, height: hb, rx: 2,
        class: !l.attribue ? 'couloir-non-attribue' : e.etiquette?.auto ? 'serie-ligne auto' : 'serie-ligne',
      }, g);
      if (l.couleur) { barre.style.fill = l.couleur; barre.style.stroke = l.couleur; }
      const cible = el('rect', { x: x1 - 3, y: yc - hauteur / 2, width: x2 - x1 + 6, height: hauteur, class: 'zone-survol' }, g);
      const survol = (ev: PointerEvent) => afficherInfo(infosEvenement(e, f), ev.clientX, ev.clientY);
      cible.addEventListener('pointermove', survol);
      cible.addEventListener('pointerdown', survol);
      cible.addEventListener('pointerleave', masquerInfo);
      cible.addEventListener('click', () => { masquerInfo(); choisir(e); });
    }
  });
  conteneur.replaceChildren(svg);
}
