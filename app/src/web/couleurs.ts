// Couleur des heures creuses, dérivée du thème.
// HP garde la couleur des graphiques du thème ; HC prend une teinte opposée
// (espace OKLCH), assez vive, lisible sur le fond des cartes et bien distincte de HP.

type Rvb = [number, number, number];
interface Lch { l: number; c: number; h: number; }

const lineaire = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function versRvb(hex: string): Rvb {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as Rvb;
}
function versHex(c: Rvb): string {
  return '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function versOklab(hex: string): Rvb {
  const [r, g, b] = versRvb(hex).map(lineaire);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLCH → sRGB linéaire (peut sortir de [0, 1] si la couleur est hors gamut). */
function lchVersLineaire({ l, c, h }: Lch): Rvb {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

/** Ramène la couleur dans l'écran (sRGB) en réduisant la vivacité, teinte et clarté conservées. */
function dansGamut(lch: Lch): string {
  let c = lch.c;
  for (let i = 0; i < 40; i++) {
    const lin = lchVersLineaire({ ...lch, c });
    if (lin.every(v => v >= -0.0005 && v <= 1.0005)) return versHex(lin.map(gamma) as Rvb);
    c *= 0.93;
  }
  return versHex(lchVersLineaire({ ...lch, c: 0 }).map(gamma) as Rvb);
}

function versLch(hex: string): Lch {
  const [l, a, b] = versOklab(hex);
  return { l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

/** Écart perçu entre deux couleurs (OKLab × 100). */
export function ecart(x: string, y: string): number {
  const p = versOklab(x), q = versOklab(y);
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

function luminance(hex: string): number {
  const [r, g, b] = versRvb(hex).map(lineaire);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contraste(x: string, y: string): number {
  const a = luminance(x), b = luminance(y);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const CONTRASTE_MIN = 3;     // objet graphique sur le fond (WCAG 1.4.11)
const ECART_MIN = 32;        // HP et HC nettement différents (OKLab × 100)
const VIVACITE_MIN = 0.12;   // évite une teinte grise quand l'accent est terne

/**
 * Couleur HC pour un thème : `hp` est la couleur des graphiques (souvent l'accent),
 * `accent` l'accent d'origine, `fond` le fond des cartes.
 * Renvoie null si aucune couleur ne convient (on garde alors le mélange par défaut).
 */
export function couleurHc(hp: string, accent: string, fond: string): string | null {
  const refHp = versLch(hp), refAccent = versLch(accent);
  // HP achromatique (noir ou blanc imposé par la lisibilité) : HC reprend la teinte de l'accent
  const teinte = refHp.c < 0.04 ? refAccent.h : refHp.h;
  const decalages = refHp.c < 0.04 ? [0, 180, 120, 240] : [180, 150, 210, 120, 240];
  const vivacite = Math.max(refHp.c, refAccent.c, VIVACITE_MIN);
  // HP noir ou blanc : on vise une clarté moyenne, pour s'en éloigner le plus possible
  const cible = refHp.c < 0.04 ? 0.6 : refHp.l;
  const clartes = Array.from({ length: 15 }, (_, i) => 0.25 + i * 0.05)
    .sort((a, b) => Math.abs(a - cible) - Math.abs(b - cible));
  // Écart exigé de plus en plus souple si le thème ne laisse pas de meilleur choix
  for (const ecartMin of [ECART_MIN, 26, 20]) {
    for (const d of decalages) {
      for (const l of clartes) {
        const candidat = dansGamut({ l, c: vivacite, h: (teinte + d) % 360 });
        if (versLch(candidat).c < VIVACITE_MIN * 0.6) continue;
        if (contraste(candidat, fond) >= CONTRASTE_MIN && ecart(candidat, hp) >= ecartMin) return candidat;
      }
    }
  }
  return null;
}
