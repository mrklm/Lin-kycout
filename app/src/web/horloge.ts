// Horloge « sept segments » de la barre du haut (HH:MM, heure locale du navigateur).
// Les chiffres sont dessinés en SVG : pas de police à télécharger, couleur = accent du thème.

const NS = 'http://www.w3.org/2000/svg';

// Segments allumés pour chaque chiffre (a en haut, puis dans le sens horaire, g au milieu)
const CHIFFRES = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];

// Segment en losange allongé, horizontal ou vertical, de longueur l à partir de (x, y)
function horizontal(x: number, y: number, l: number): string {
  return `${x},${y} ${x + 1},${y - 1} ${x + l - 1},${y - 1} ${x + l},${y} ${x + l - 1},${y + 1} ${x + 1},${y + 1}`;
}
function vertical(x: number, y: number, l: number): string {
  return `${x},${y} ${x + 1},${y + 1} ${x + 1},${y + l - 1} ${x},${y + l} ${x - 1},${y + l - 1} ${x - 1},${y + 1}`;
}

// Chiffre de 10 × 18 unités
const SEGMENTS: Record<string, string> = {
  a: horizontal(1.2, 1, 7.6),
  b: vertical(9, 1.2, 7.6),
  c: vertical(9, 9.2, 7.6),
  d: horizontal(1.2, 17, 7.6),
  e: vertical(1, 9.2, 7.6),
  f: vertical(1, 1.2, 7.6),
  g: horizontal(1.2, 9, 7.6),
};

const POSITIONS = [0, 13, 31, 44];   // abscisse de chaque chiffre ; les deux points sont entre 23 et 31

function element<K extends keyof SVGElementTagNameMap>(nom: K, attributs: Record<string, string>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, nom);
  for (const [cle, valeur] of Object.entries(attributs)) e.setAttribute(cle, valeur);
  return e;
}

export function construireHorloge(conteneur: HTMLElement): void {
  const svg = element('svg', { viewBox: '-2 -1 58 20', 'aria-hidden': 'true', focusable: 'false' });
  const incline = element('g', { transform: 'skewX(-6) translate(1 0)' });
  svg.append(incline);

  const chiffres: Record<string, SVGPolygonElement>[] = POSITIONS.map(x => {
    const g = element('g', { transform: `translate(${x} 0)` });
    incline.append(g);
    const segs: Record<string, SVGPolygonElement> = {};
    for (const [nom, points] of Object.entries(SEGMENTS)) {
      segs[nom] = element('polygon', { points, class: 'segment' });
      g.append(segs[nom]);
    }
    return segs;
  });
  const deuxPoints = element('g', { class: 'segment allume deux-points' });
  deuxPoints.append(
    element('rect', { x: '26.2', y: '4.7', width: '1.8', height: '1.8' }),
    element('rect', { x: '25.4', y: '11.7', width: '1.8', height: '1.8' }),
  );
  incline.append(deuxPoints);
  conteneur.replaceChildren(svg);

  let affichee = '';
  const maj = (): void => {
    const maintenant = new Date();
    const hh = String(maintenant.getHours()).padStart(2, '0');
    const mm = String(maintenant.getMinutes()).padStart(2, '0');
    deuxPoints.classList.toggle('eteint', maintenant.getSeconds() % 2 === 1);
    const texte = hh + mm;
    if (texte === affichee) return;
    affichee = texte;
    [...texte].forEach((c, i) => {
      const allumes = CHIFFRES[Number(c)];
      for (const [nom, seg] of Object.entries(chiffres[i])) seg.classList.toggle('allume', allumes.includes(nom));
    });
    conteneur.setAttribute('aria-label', `Il est ${Number(hh)} h ${mm}`);
  };
  maj();
  // Recalé sur le début de chaque seconde pour que les minutes changent à l'heure pile
  const suivante = (): void => { window.setTimeout(() => { maj(); suivante(); }, 1000 - (Date.now() % 1000) + 5); };
  suivante();
}
