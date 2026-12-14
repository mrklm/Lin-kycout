// Vue circulaire : horloge des 24 dernières heures.
// - anneau extérieur : énergie consommée par quart d'heure (HC à l'intérieur, HP à l'extérieur),
//   placée selon l'heure de la journée (minuit en haut, sens des aiguilles d'une montre) ;
// - anneau intérieur : répartition HP / HC de la journée en cours ;
// - centre : une page au choix (puissance en direct et bilan du jour, hier, mois…), voir app.ts.
// Couleurs : uniquement les classes du thème (serie-hp, serie-hc…).

import type { Energie } from '../commun/api.js';
import { afficherInfo, el, masquerInfo } from './graphiques.js';

/**
 * Ligne de texte du centre : `valeur` (grand chiffre), `detail` (moyen, gras), `libelle` (petit, discret),
 * `hphc` (« HP … – HC … » dans les couleurs des séries), `espace` (blanc entre deux groupes).
 */
export type LigneCentre =
  | { style: 'valeur' | 'detail' | 'libelle'; texte: string }
  | { style: 'hphc'; hp: string; hc: string }
  | { style: 'espace' };

export interface DonneesCirculaire {
  energie: Energie;
  jour: { hp: number; hc: number };
  centre: LigneCentre[];
  page: { numero: number; total: number };   // points sous le texte (numero à partir de 0)
  flechesDedans: boolean;                     // les boutons ◁ ▷ sont de part et d'autre du centre
  formats: {
    heure: (t: number) => string;
    wh: (x: number) => string;
    kwh: (x: number) => string;
    euros: (x: number) => string;
    nombre: (x: number) => string;
  };
}

const TOUR = Math.PI * 2;

/** Angle (radians, 0 = minuit en haut) de l'instant t, en heure locale. */
function angle(t: number): number {
  const d = new Date(t);
  return ((d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600) / 24) * TOUR;
}

export function point(cx: number, cy: number, r: number, a: number): string {
  return `${(cx + r * Math.sin(a)).toFixed(2)},${(cy - r * Math.cos(a)).toFixed(2)}`;
}

/** Secteur d'anneau entre les rayons r1 < r2 et les angles a1 < a2. */
export function secteur(cx: number, cy: number, r1: number, r2: number, a1: number, a2: number): string {
  // Tour complet : deux demi-anneaux (un arc dont les extrémités se confondent ne se dessine pas)
  if (a2 - a1 >= TOUR - 0.01) {
    const m = a1 + Math.PI;
    return secteur(cx, cy, r1, r2, a1, m) + secteur(cx, cy, r1, r2, m, a1 + TOUR);
  }
  const grand = a2 - a1 > Math.PI ? 1 : 0;
  return `M${point(cx, cy, r2, a1)}A${r2},${r2} 0 ${grand} 1 ${point(cx, cy, r2, a2)}`
    + `L${point(cx, cy, r1, a2)}A${r1},${r1} 0 ${grand} 0 ${point(cx, cy, r1, a1)}Z`;
}

/**
 * Dessine l'horloge. Renvoie le rayon intérieur du centre (px), qui sert à placer les boutons ◁ ▷,
 * ou null si la place manque. Les autres éléments du conteneur (boutons) sont conservés.
 */
export function dessinerCirculaire(conteneur: HTMLElement, d: DonneesCirculaire): number | null {
  const W = conteneur.clientWidth, H = conteneur.clientHeight;
  if (W < 120 || H < 120) return null;
  const f = d.formats;
  const cx = W / 2, cy = H / 2;
  const R = Math.min(W, H) / 2 - 22;          // bord extérieur (place pour les heures)
  const rBase = R * (R < 200 ? 0.62 : 0.56);  // pied des barres (petit écran : centre un peu plus grand)
  const rAnneau2 = rBase - 10, rAnneau1 = rAnneau2 - Math.max(8, R * 0.07);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'graphique', role: 'img' });
  svg.setAttribute('aria-label', 'Énergie consommée par quart d’heure sur les dernières 24 heures');

  const pts = d.energie.points;
  const max = Math.max(1, ...pts.map(p => p.hp + p.hc));
  const echelle = (wh: number) => (wh / max) * (R - rBase);

  // Repères : cercles à mi-hauteur et au maximum, graduations horaires
  for (const part of [0.5, 1]) {
    el('circle', { cx, cy, r: rBase + (R - rBase) * part, class: 'grille', fill: 'none' }, svg);
  }
  el('circle', { cx, cy, r: rBase, class: 'axe', fill: 'none' }, svg);
  const tx = el('text', { x: cx + 4, y: cy - R + 10, class: 'graduation' }, svg);
  tx.textContent = f.wh(max);
  for (let h = 0; h < 24; h += 3) {
    const a = (h / 24) * TOUR;
    const [x, y] = point(cx, cy, R + 12, a).split(',').map(Number);
    const t = el('text', { x, y: y + 4, class: 'graduation', 'text-anchor': 'middle' }, svg);
    t.textContent = `${h} h`;
  }

  // Barres par quart d'heure
  const pasA = (d.energie.pas / 86_400_000) * TOUR;
  const ecart = Math.min(pasA * 0.18, 2 / R);   // ≈ 2 px d'écart entre barres
  for (const p of pts) {
    const a1 = angle(p.t) + ecart / 2, a2 = angle(p.t) + pasA - ecart / 2;
    const rHc = rBase + echelle(p.hc);
    if (p.hc > 0) el('path', { d: secteur(cx, cy, rBase, rHc, a1, a2), class: 'serie-hc' }, svg);
    if (p.hp > 0) {
      const r0 = p.hc > 0 ? rHc + 2 : rBase;   // 2 px d'écart entre HC et HP
      const r1 = rBase + echelle(p.hc + p.hp);
      if (r1 > r0) el('path', { d: secteur(cx, cy, r0, r1, a1, a2), class: 'serie-hp' }, svg);
    }
    const cible = el('path', { d: secteur(cx, cy, rBase, R, a1 - ecart / 2, a2 + ecart / 2), class: 'zone-survol' }, svg);
    const survol = (ev: PointerEvent) => afficherInfo([
      `${f.heure(p.t)} – ${f.heure(p.t + d.energie.pas)}`,
      `Heures pleines : ${f.wh(p.hp)}`,
      `Heures creuses : ${f.wh(p.hc)}`,
      `Puissance moyenne : ${f.nombre(((p.hp + p.hc) * 3_600_000) / d.energie.pas)} W`,
    ], ev.clientX, ev.clientY);
    cible.addEventListener('pointermove', survol);
    cible.addEventListener('pointerdown', survol);
    cible.addEventListener('pointerleave', masquerInfo);
  }

  // Aiguille « maintenant » : sépare le jour en cours de la veille
  const aMaintenant = angle(d.energie.a);
  el('line', {
    x1: point(cx, cy, rAnneau2 + 4, aMaintenant).split(',')[0], y1: point(cx, cy, rAnneau2 + 4, aMaintenant).split(',')[1],
    x2: point(cx, cy, R + 4, aMaintenant).split(',')[0], y2: point(cx, cy, R + 4, aMaintenant).split(',')[1],
    class: 'aiguille',
  }, svg);

  // Anneau intérieur : HC puis HP pour la journée en cours
  const total = d.jour.hp + d.jour.hc;
  if (total <= 0) {
    el('path', { d: secteur(cx, cy, rAnneau1, rAnneau2, 0, TOUR), class: 'anneau-vide' }, svg);
  } else {
    const ecartA = 2 / rAnneau2;
    let debut = 0;
    for (const [classe, valeur, nom] of [['serie-hc', d.jour.hc, 'Heures creuses'], ['serie-hp', d.jour.hp, 'Heures pleines']] as const) {
      if (valeur <= 0) continue;
      const fin = debut + (valeur / total) * TOUR;
      const seul = valeur === total;
      const chemin = el('path', {
        d: secteur(cx, cy, rAnneau1, rAnneau2, debut + (seul ? 0 : ecartA / 2), fin - (seul ? 0 : ecartA / 2)),
        class: classe,
      }, svg);
      const part = Math.round((valeur / total) * 100);
      const survol = (ev: PointerEvent) => afficherInfo(
        [`Aujourd'hui, ${nom.toLowerCase()}`, `${f.kwh(valeur)} (${part} %)`], ev.clientX, ev.clientY);
      chemin.addEventListener('pointermove', survol);
      chemin.addEventListener('pointerdown', survol);
      chemin.addEventListener('pointerleave', masquerInfo);
      debut = fin;
    }
  }

  const ancien = conteneur.querySelector(':scope > svg');
  if (ancien) ancien.replaceWith(svg);
  else conteneur.prepend(svg);
  dessinerCentre(svg, cx, cy, rAnneau1, d);   // une fois dans la page : la largeur des textes se mesure
  return rAnneau1;
}

/** Taille des boutons ◁ ▷ (px) pour un centre de rayon r : partagée avec app.ts. */
export const tailleFleche = (r: number) => Math.round(Math.min(30, Math.max(16, r * 0.2)));

/** Texte du centre, centré verticalement ; une ligne trop longue est réduite pour tenir dans le cercle. */
function dessinerCentre(svg: SVGSVGElement, cx: number, cy: number, r: number, d: DonneesCirculaire): void {
  const taille = Math.max(22, r * 0.42);
  const brut = (l: LigneCentre) => l.style === 'valeur' ? taille
    : l.style === 'detail' ? Math.max(12, taille * 0.38)
      : l.style === 'espace' ? taille * 0.16
        : Math.max(10, taille * 0.27);
  const interligne = (l: LigneCentre) => (l.style === 'valeur' ? 1.05 : 1.35);
  const rp = Math.max(2.5, r * 0.016);           // rayon d'un point de pagination
  const points = d.page.total > 1 ? rp * 5.5 : 0;   // place réservée aux points
  // trop de lignes pour le cercle : tout est réduit dans la même proportion
  const hauteurBrute = d.centre.reduce((s, l) => s + brut(l) * interligne(l), 0);
  const k = Math.min(1, (r * 1.62 - points) / hauteurBrute);
  const corps = (l: LigneCentre) => brut(l) * k;
  const hauteur = (l: LigneCentre) => corps(l) * interligne(l);
  const total = d.centre.reduce((s, l) => s + hauteur(l), 0) + points;
  // largeur disponible : corde du cercle, et entre les boutons s'ils sont dans le centre
  const entreFleches = d.flechesDedans ? 2 * (r * 0.84 - tailleFleche(r) / 2 - 4) : Infinity;
  let y = cy - total / 2;
  for (const l of d.centre) {
    const h = hauteur(l);
    if (l.style !== 'espace') {
      const fs = corps(l);
      const haut = Math.max(Math.abs(y - cy), Math.abs(y + h - cy));   // bord de la ligne le plus éloigné du centre
      const corde = 2 * Math.sqrt(Math.max(0, r * r - haut * haut)) - 8;
      const largeur = Math.max(20, Math.min(corde, entreFleches));
      const base = y + h / 2 + fs * 0.35;
      const classe = l.style === 'valeur' ? 'centre-valeur' : l.style === 'libelle' ? 'centre-libelle' : 'centre-detail';
      const t = el('text', { x: cx, y: base, class: classe, 'text-anchor': 'middle', 'font-size': fs.toFixed(1) }, svg);
      if (l.style === 'hphc') {
        el('tspan', { class: 'centre-hp' }, t).textContent = `HP ${l.hp}`;
        el('tspan', { class: 'centre-libelle' }, t).textContent = ' – ';
        el('tspan', { class: 'centre-hc' }, t).textContent = `HC ${l.hc}`;
      } else {
        t.textContent = l.texte;
      }
      // trop large : police réduite pour tenir dans le cercle
      const mesure = t.getComputedTextLength();
      if (mesure > largeur) t.setAttribute('font-size', Math.max(7, (fs * largeur) / mesure).toFixed(1));
    }
    y += h;
  }
  // Points de pagination : le point plein indique la page affichée
  if (points) {
    const ecart = rp * 4.4, y0 = y + points / 2 + 2;
    const x0 = cx - ((d.page.total - 1) * ecart) / 2;
    for (let i = 0; i < d.page.total; i++) {
      el('circle', { cx: x0 + i * ecart, cy: y0, r: i === d.page.numero ? rp * 1.4 : rp, class: i === d.page.numero ? 'centre-point actif' : 'centre-point' }, svg);
    }
  }
}
