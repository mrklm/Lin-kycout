// Graphiques SVG sans bibliothèque. Les couleurs viennent uniquement des
// variables CSS du thème actif (voir style.css) : rien n'est imposé ici.

const SVG = 'http://www.w3.org/2000/svg';

/** Facteur de taille des éléments (1 ; 1,2 sur tablette tactile), lu dans la variable CSS --zoom. */
export function zoom(): number {
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--zoom'));
  return Number.isFinite(z) && z > 0 ? z : 1;
}

export function el<K extends keyof SVGElementTagNameMap>(
  tag: K, attrs: Record<string, string | number>, parent?: Element,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

/** Graduation « ronde » : 1, 2, 2,5 ou 5 × 10^n, environ 4 intervalles. */
function graduations(max: number): number[] {
  if (max <= 0) max = 1;
  const brut = max / 4, p = 10 ** Math.floor(Math.log10(brut));
  const pas = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= brut) ?? 10 * p;
  const n = Math.ceil(max / pas - 1e-9);
  return Array.from({ length: n + 1 }, (_, i) => i * pas);
}

// ---------- Infobulle partagée ----------

let infobulle: HTMLDivElement | null = null;

export function afficherInfo(lignes: string[], x: number, y: number): void {
  if (!infobulle) {
    infobulle = document.createElement('div');
    infobulle.className = 'infobulle';
    infobulle.setAttribute('role', 'status');
    document.body.appendChild(infobulle);
  }
  infobulle.replaceChildren(...lignes.map((l, i) => {
    const d = document.createElement('div');
    d.textContent = l;
    if (i === 0) d.className = 'infobulle-titre';
    return d;
  }));
  infobulle.hidden = false;
  const r = infobulle.getBoundingClientRect();
  const gauche = x + 14 + r.width > window.innerWidth ? x - 14 - r.width : x + 14;
  infobulle.style.left = `${Math.max(4, gauche)}px`;
  infobulle.style.top = `${Math.max(4, y - r.height - 10)}px`;
}

export function masquerInfo(): void {
  if (infobulle) infobulle.hidden = true;
}

function messageVide(conteneur: HTMLElement, texte: string): void {
  const p = document.createElement('p');
  p.className = 'vide';
  p.textContent = texte;
  conteneur.replaceChildren(p);
}

// ---------- Courbe ----------

export interface PointCourbe { t: number; v: number; min?: number; max?: number }

export interface OptionsCourbe {
  points: PointCourbe[];
  pas: number;                 // durée nominale entre deux points (ms)
  de: number;
  a: number;
  references?: { valeur: number; libelle: string }[];
  formatAxeT: (t: number) => string;
  infos: (p: PointCourbe) => string[];
  formatAxeV: (v: number) => string;
  vide: string;
  marqueurs?: boolean;         // pastilles sur chaque point (séries courtes)
}

export function dessinerCourbe(conteneur: HTMLElement, o: OptionsCourbe): void {
  if (!o.points.length) return messageVide(conteneur, o.vide);
  const W = conteneur.clientWidth, Hh = conteneur.clientHeight;
  if (W < 60 || Hh < 60) return;   // cadre masqué : rien à dessiner
  const z = zoom(), mg = 40 * z, md = 8, mh = 10, mb = 20 * z;
  const larg = W - mg - md, haut = Hh - mh - mb;

  const hautes = o.points.map(p => p.max ?? p.v);
  let ymax = Math.max(...hautes);
  const refs = (o.references ?? []).filter(r => r.valeur <= ymax * 1.25);
  for (const r of refs) ymax = Math.max(ymax, r.valeur);
  const ticks = graduations(ymax * 1.05);
  const top = ticks[ticks.length - 1];

  const x = (t: number) => mg + ((t - o.de) / (o.a - o.de)) * larg;
  const y = (v: number) => mh + haut - (v / top) * haut;

  const svg = el('svg', { viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, class: 'graphique', role: 'img' });

  for (const t of ticks) {
    el('line', { x1: mg, x2: W - md, y1: y(t), y2: y(t), class: t === 0 ? 'axe' : 'grille' }, svg);
    const tx = el('text', { x: mg - 6, y: y(t) + 4, class: 'graduation', 'text-anchor': 'end' }, svg);
    tx.textContent = o.formatAxeV(t);
  }
  const nbT = W < 300 ? 2 : W < 480 ? 3 : 5;
  for (let i = 0; i < nbT; i++) {
    const t = o.de + ((o.a - o.de) * i) / (nbT - 1);
    const tx = el('text', {
      x: x(t), y: Hh - 5, class: 'graduation',
      'text-anchor': i === 0 ? 'start' : i === nbT - 1 ? 'end' : 'middle',
    }, svg);
    tx.textContent = o.formatAxeT(t);
  }

  // Segments continus (coupure quand des mesures manquent)
  const segments: PointCourbe[][] = [];
  let courant: PointCourbe[] = [];
  for (const p of o.points) {
    const prec = courant[courant.length - 1];
    if (prec && p.t - prec.t > o.pas * 2.5) { segments.push(courant); courant = []; }
    courant.push(p);
  }
  segments.push(courant);

  for (const s of segments) {
    if (s[0].min !== undefined && s.length > 1) {
      const haut = s.map(p => `${x(p.t)},${y(p.max ?? p.v)}`);
      const bas = s.slice().reverse().map(p => `${x(p.t)},${y(p.min ?? p.v)}`);
      el('polygon', { points: [...haut, ...bas].join(' '), class: 'bande' }, svg);
    }
  }
  for (const s of segments) {
    if (s.length === 1) {
      el('circle', { cx: x(s[0].t), cy: y(s[0].v), r: 3, class: 'point' }, svg);
      continue;
    }
    el('path', { d: s.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(''), class: 'ligne' }, svg);
    if (o.marqueurs) for (const p of s) el('circle', { cx: x(p.t), cy: y(p.v), r: 4, class: 'point' }, svg);
  }

  for (const r of refs) {
    el('line', { x1: mg, x2: W - md, y1: y(r.valeur), y2: y(r.valeur), class: 'reference' }, svg);
    const tx = el('text', { x: W - md, y: y(r.valeur) - 4, class: 'graduation', 'text-anchor': 'end' }, svg);
    tx.textContent = r.libelle;
  }

  // Survol : réticule + infobulle
  const reticule = el('line', { y1: mh, y2: mh + haut, class: 'reticule', visibility: 'hidden' }, svg);
  const marque = el('circle', { r: 5, class: 'point actif', visibility: 'hidden' }, svg);
  const zone = el('rect', { x: mg, y: mh, width: larg, height: haut, class: 'zone-survol' }, svg);
  const survol = (ev: PointerEvent) => {
    const r = svg.getBoundingClientRect();
    const t = o.de + ((ev.clientX - r.left) * (W / r.width) - mg) / larg * (o.a - o.de);
    let lo = 0, hi = o.points.length - 1;
    while (lo < hi) { const mi = (lo + hi) >> 1; if (o.points[mi].t < t) lo = mi + 1; else hi = mi; }
    const p = lo > 0 && t - o.points[lo - 1].t < o.points[lo].t - t ? o.points[lo - 1] : o.points[lo];
    for (const a of [reticule, marque]) a.setAttribute('visibility', 'visible');
    reticule.setAttribute('x1', String(x(p.t)));
    reticule.setAttribute('x2', String(x(p.t)));
    marque.setAttribute('cx', String(x(p.t)));
    marque.setAttribute('cy', String(y(p.v)));
    afficherInfo(o.infos(p), ev.clientX, ev.clientY);
  };
  zone.addEventListener('pointermove', survol);
  zone.addEventListener('pointerdown', survol);
  zone.addEventListener('pointerleave', () => {
    for (const a of [reticule, marque]) a.setAttribute('visibility', 'hidden');
    masquerInfo();
  });

  conteneur.replaceChildren(svg);
}

// ---------- Colonnes empilées ----------

export interface Colonne {
  libelle: string;       // sous l'axe
  valeurs: number[];     // une valeur par série, de bas en haut
  partiel?: boolean;
  infos: string[];       // lignes de l'infobulle
}

export interface OptionsColonnes {
  colonnes: Colonne[];
  classes: string[];     // classe CSS de chaque série (couleur du thème)
  formatAxeV: (v: number) => string;
  vide: string;
}

export function dessinerColonnes(conteneur: HTMLElement, o: OptionsColonnes): void {
  if (!o.colonnes.length) return messageVide(conteneur, o.vide);
  const W = conteneur.clientWidth, Hh = conteneur.clientHeight;
  if (W < 60 || Hh < 60) return;
  const z = zoom(), mg = 36 * z, md = 4, mh = 8, mb = 20 * z;
  const larg = W - mg - md, haut = Hh - mh - mb;
  const n = o.colonnes.length, bande = larg / n;
  const ep = Math.max(2, Math.min(24, bande * 0.7));

  const ticks = graduations(Math.max(...o.colonnes.map(c => c.valeurs.reduce((s, v) => s + v, 0))) * 1.05);
  const top = ticks[ticks.length - 1];
  const y = (v: number) => mh + haut - (v / top) * haut;

  const svg = el('svg', { viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, class: 'graphique', role: 'img' });
  for (const t of ticks) {
    el('line', { x1: mg, x2: W - md, y1: y(t), y2: y(t), class: t === 0 ? 'axe' : 'grille' }, svg);
    const tx = el('text', { x: mg - 6, y: y(t) + 4, class: 'graduation', 'text-anchor': 'end' }, svg);
    tx.textContent = o.formatAxeV(t);
  }

  const chaque = Math.max(1, Math.ceil(40 / bande));
  const groupes: SVGGElement[] = [];
  o.colonnes.forEach((c, i) => {
    const cx = mg + bande * (i + 0.5), x0 = cx - ep / 2;
    const g = el('g', { class: c.partiel ? 'colonne partiel' : 'colonne' }, svg);
    groupes.push(g);
    let cumul = 0;
    const derniere = c.valeurs.reduce((d, v, k) => (v > 0 ? k : d), -1);
    c.valeurs.forEach((v, k) => {
      if (v <= 0) return;
      const yb = y(cumul) - (cumul > 0 ? 2 : 0);   // 2 px d'écart entre segments
      cumul += v;
      const yh = y(cumul);
      const h = yb - yh;
      if (h <= 0.5) return;
      const rr = k === derniere ? Math.min(4, h, ep / 2) : 0;   // haut arrondi, base carrée
      el('path', {
        d: `M${x0},${yb}V${yh + rr}Q${x0},${yh} ${x0 + rr},${yh}H${x0 + ep - rr}Q${x0 + ep},${yh} ${x0 + ep},${yh + rr}V${yb}Z`,
        class: o.classes[k],
      }, g);
    });
    if (i % chaque === (n - 1) % chaque) {
      const tx = el('text', { x: cx, y: Hh - 5, class: 'graduation', 'text-anchor': 'middle' }, svg);
      tx.textContent = c.libelle;
    }
    const cible = el('rect', { x: mg + bande * i, y: mh, width: bande, height: haut, class: 'zone-survol' }, svg);
    const survol = (ev: PointerEvent) => {
      groupes.forEach((gr, j) => gr.classList.toggle('estompe', j !== i));
      afficherInfo(c.infos, ev.clientX, ev.clientY);
    };
    cible.addEventListener('pointermove', survol);
    cible.addEventListener('pointerdown', survol);
    cible.addEventListener('pointerleave', () => {
      groupes.forEach(gr => gr.classList.remove('estompe'));
      masquerInfo();
    });
  });

  conteneur.replaceChildren(svg);
}
