// Vue « Journal des événements » : frise de la journée et liste des appareils repérés.
// Couleurs : celles du thème (classes CSS), sauf pour un appareil qui a sa propre couleur.

import type { Evenement, Journal } from '../commun/api.js';
import { afficherInfo, el, masquerInfo } from './graphiques.js';

export interface FormatsJournal {
  heure: (t: number) => string;
  duree: (ms: number) => string;
  va: (x: number) => string;
  energie: (wh: number) => string;
}

export function infosEvenement(e: Evenement, f: FormatsJournal): string[] {
  return [
    `${f.heure(e.debut)} → ${e.enCours ? 'en cours' : f.heure(e.fin)}${e.etiquette ? ` · ${e.etiquette.nom}` : ''}`,
    `Puissance : ${f.va(e.puissance)}`,
    `Fonctionnement : ${f.duree(e.duree)}${e.cycles > 1 ? ` en ${e.cycles} cycles` : ''}`,
    `Énergie : ≈ ${f.energie(e.energie)}`,
  ];
}

/** Frise : chaque événement est un trait placé à son heure (abscisse) et à sa puissance (ordonnée). */
export function dessinerFrise(
  conteneur: HTMLElement, j: Journal, evenements: Evenement[], f: FormatsJournal, choisir: (e: Evenement) => void,
): void {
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
  const mg = 40, md = 8, mh = 10, mb = 20;
  const larg = W - mg - md, haut = H - mh - mb;
  const max = Math.max(...evenements.map(e => e.puissance)) * 1.1;
  const pasV = [100, 200, 250, 500, 1000, 2000, 2500, 5000].find(p => max / p <= 4) ?? 5000;
  const x = (t: number) => mg + ((t - j.debut) / (j.fin - j.debut)) * larg;
  const y = (v: number) => mh + haut - (v / (Math.ceil(max / pasV) * pasV)) * haut;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'graphique', role: 'img' });
  svg.setAttribute('aria-label', 'Frise des appareils repérés dans la journée');
  for (let v = 0; v <= Math.ceil(max / pasV) * pasV; v += pasV) {
    el('line', { x1: mg, x2: W - md, y1: y(v), y2: y(v), class: v === 0 ? 'axe' : 'grille' }, svg);
    const t = el('text', { x: mg - 6, y: y(v) + 4, class: 'graduation', 'text-anchor': 'end' }, svg);
    t.textContent = v >= 1000 ? `${v / 1000} k` : String(v);
  }
  const pasH = W < 420 ? 6 : 3;
  for (let h = 0; h <= 24; h += pasH) {
    const t = el('text', {
      x: x(j.debut + (h / 24) * (j.fin - j.debut)), y: H - 5, class: 'graduation',
      'text-anchor': h === 0 ? 'start' : h === 24 ? 'end' : 'middle',
    }, svg);
    t.textContent = `${h} h`;
  }
  const maintenant = Date.now();
  if (maintenant > j.debut && maintenant < j.fin) {
    el('line', { x1: x(maintenant), x2: x(maintenant), y1: mh, y2: mh + haut, class: 'reticule' }, svg);
  }

  for (const e of evenements) {
    const x1 = x(e.debut), x2 = Math.max(x1 + 3, x(Math.min(e.fin, j.fin)));
    const g = el('g', { class: e.cycles > 1 ? 'evenement serie' : 'evenement' }, svg);
    const trait = el('rect', { x: x1, y: y(e.puissance) - 3, width: x2 - x1, height: 6, rx: 3, class: 'serie-ligne' }, g);
    if (e.etiquette?.couleur) trait.style.fill = e.etiquette.couleur;
    const cible = el('rect', { x: x1 - 4, y: y(e.puissance) - 9, width: x2 - x1 + 8, height: 18, class: 'zone-survol' }, g);
    const survol = (ev: PointerEvent) => afficherInfo(infosEvenement(e, f), ev.clientX, ev.clientY);
    cible.addEventListener('pointermove', survol);
    cible.addEventListener('pointerdown', survol);
    cible.addEventListener('pointerleave', masquerInfo);
    cible.addEventListener('click', () => { masquerInfo(); choisir(e); });
  }
  conteneur.replaceChildren(svg);
}
