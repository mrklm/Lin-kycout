// Journal des événements : repère dans les mesures brutes les « marches » de puissance
// (un appareil qui s'allume ou s'éteint), associe chaque allumage à l'extinction de même
// hauteur, puis regroupe les cycles répétés d'un même appareil (thermostat, compresseur).
// Fonctions pures, testées dans test/evenements.test.ts.

import type { Evenement } from '../commun/api.ts';

export interface PointBrut { ts: number; papp: number }

export interface Marche {
  ts: number;
  delta: number;   // VA, positif = allumage, négatif = extinction
  niveau: number;  // VA : puissance totale juste après la marche
}

export interface OptionsDetection {
  seuil: number;        // VA : plus petite marche retenue
  trou: number;         // ms : au-delà, les mesures sont considérées comme interrompues
  tolerance: number;    // part (0..1) d'écart admis entre allumage et extinction
  toleranceMin: number; // VA : écart toujours admis (résolution de la TIC : 10 VA)
  ecartCycles: number;  // ms : deux cycles plus proches que ça sont regroupés
  dureeMaxOuvert: number; // ms : un allumage sans extinction est oublié après ce délai
}

export const OPTIONS_DETECTION: OptionsDetection = {
  seuil: 80,
  trou: 30_000,
  tolerance: 0.2,
  toleranceMin: 80,
  ecartCycles: 15 * 60_000,
  dureeMaxOuvert: 12 * 3_600_000,
};

const mediane = (v: number[]): number => {
  const t = [...v].sort((a, b) => a - b), m = t.length >> 1;
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
};

/**
 * Repère les marches. Une marche n'est retenue que si deux mesures consécutives
 * s'écartent du palier précédent : un pic isolé (démarrage de moteur) est ignoré.
 * Renvoie aussi les instants où les mesures s'interrompent.
 */
export function detecterMarches(points: PointBrut[], o: OptionsDetection): { marches: Marche[]; coupures: number[] } {
  const marches: Marche[] = [], coupures: number[] = [];
  let palier: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i > 0 && p.ts - points[i - 1].ts > o.trou) {
      coupures.push(p.ts);
      palier = [];
    }
    if (!palier.length) { palier = [p.papp]; continue; }

    const niveau = palier.reduce((s, v) => s + v, 0) / palier.length;
    const ecart = p.papp - niveau;
    // Le nouveau palier doit être confirmé par la mesure suivante, proche de celle-ci
    // (sinon c'est un pic de démarrage ou une valeur intermédiaire).
    const proche = (q: PointBrut) => Math.abs(q.papp - p.papp) < Math.max(o.seuil, 0.25 * Math.abs(ecart));
    const confirmes = [p];
    for (let k = i + 1; k < Math.min(points.length, i + 3); k++) {
      const q = points[k];
      if (q.ts - points[k - 1].ts > o.trou || !proche(q)) break;
      confirmes.push(q);
    }

    if (Math.abs(ecart) >= o.seuil && confirmes.length >= 2) {
      const nouveau = mediane(confirmes.map(q => q.papp));
      marches.push({ ts: p.ts, delta: Math.round(nouveau - niveau), niveau: Math.round(nouveau) });
      palier = [p.papp];
    } else if (Math.abs(ecart) < o.seuil) {   // une valeur isolée hors du palier n'est pas prise en compte
      palier.push(p.papp);
      if (palier.length > 6) palier.shift();
    }
  }
  return { marches, coupures };
}

/**
 * Associe chaque extinction à l'allumage encore ouvert de hauteur la plus proche
 * (à tolérance près ; à égalité, le plus récent). Une coupure des mesures oublie
 * les allumages ouverts.
 *
 * Garde-fou physique : les appareils encore allumés ne peuvent pas consommer plus que
 * la puissance totale mesurée. Deux appareils allumés dans les mêmes 5 s forment une
 * seule marche (ex. 1 900 + 1 850 VA = 3 750 VA) qui ne retrouve jamais d'extinction de
 * même hauteur, puisqu'ils s'éteignent séparément. Quand la puissance descend sous la
 * somme des allumages ouverts, une extinction sans partenaire est donc découpée dans
 * l'allumage plus grand qu'elle (le reste reste ouvert) ; s'il le faut encore, les
 * allumages ouverts les plus anciens sont oubliés.
 */
export function apparier(
  marches: Marche[], coupures: number[], fin: number, enDirect: boolean, o: OptionsDetection,
): Evenement[] {
  const ouverts: { ts: number; puissance: number }[] = [];
  const evenements: Evenement[] = [];
  const etapes = [
    ...marches.map(m => ({ ts: m.ts, delta: m.delta, niveau: m.niveau })),
    ...coupures.map(ts => ({ ts, delta: 0, niveau: 0 })),
  ].sort((a, b) => a.ts - b.ts || (a.delta === 0 ? -1 : 1));
  const tolere = (p: number) => Math.max(o.toleranceMin, o.tolerance * p);
  const somme = () => ouverts.reduce((s, ou) => s + ou.puissance, 0);
  const trop = (niveau: number) => somme() - niveau > tolere(somme());
  const fermer = (debut: number, finEv: number, puissance: number) => {
    const duree = finEv - debut;
    evenements.push({ debut, fin: finEv, puissance, duree, cycles: 1, energie: (puissance * duree) / 3_600_000, enCours: false });
  };

  for (const e of etapes) {
    if (e.delta === 0) { ouverts.length = 0; continue; }
    if (e.delta > 0) { ouverts.push({ ts: e.ts, puissance: e.delta }); continue; }
    const amplitude = -e.delta;
    let choix = -1, meilleur = Infinity;
    ouverts.forEach((ou, k) => {
      const diff = Math.abs(ou.puissance - amplitude);
      if (diff <= tolere(ou.puissance) && diff <= meilleur) {
        meilleur = diff;
        choix = k;
      }
    });
    if (choix >= 0) {
      const [ou] = ouverts.splice(choix, 1);
      fermer(ou.ts, e.ts, Math.round((ou.puissance + amplitude) / 2));
    } else if (trop(e.niveau)) {
      // Extinction d'une partie d'un allumage groupé : le plus récent assez grand
      let k = ouverts.length - 1;
      while (k >= 0 && ouverts[k].puissance - amplitude <= tolere(amplitude)) k--;
      if (k >= 0) {
        fermer(ouverts[k].ts, e.ts, amplitude);
        ouverts[k].puissance -= amplitude;
      }
    }
    // sinon : extinction d'un appareil allumé avant le début de l'analyse
    while (ouverts.length && trop(e.niveau)) ouverts.shift();
  }

  if (enDirect) {
    for (const ou of ouverts) {
      if (fin - ou.ts > o.dureeMaxOuvert) continue;
      const duree = fin - ou.ts;
      evenements.push({ debut: ou.ts, fin, puissance: ou.puissance, duree, cycles: 1, energie: (ou.puissance * duree) / 3_600_000, enCours: true });
    }
  }
  return evenements.sort((a, b) => a.debut - b.debut);
}

/** Regroupe les cycles successifs d'une même puissance (thermostat, compresseur…). */
export function regrouper(evenements: Evenement[], o: OptionsDetection): Evenement[] {
  const series: Evenement[] = [];
  for (const e of [...evenements].sort((a, b) => a.debut - b.debut)) {
    let cible: Evenement | undefined;
    for (let k = series.length - 1; k >= 0; k--) {
      const s = series[k];
      if (e.debut - s.fin > o.ecartCycles) continue;
      if (s.enCours || e.debut < s.fin) continue;
      if (Math.abs(s.puissance - e.puissance) <= Math.max(o.toleranceMin, o.tolerance * s.puissance)) { cible = s; break; }
    }
    if (!cible) { series.push({ ...e }); continue; }
    cible.puissance = Math.round((cible.puissance * cible.duree + e.puissance * e.duree) / (cible.duree + e.duree || 1));
    cible.fin = e.fin;
    cible.duree += e.duree;
    cible.cycles += e.cycles;
    cible.energie += e.energie;
    cible.enCours = e.enCours;
  }
  return series;
}

/**
 * Analyse complète. `points` doit couvrir un peu avant `debut` (pour connaître les
 * appareils déjà allumés) et un peu après `fin` (pour voir leur extinction).
 * Ne garde que les séries qui commencent dans [debut, fin).
 */
export function analyser(
  points: PointBrut[], debut: number, fin: number, enDirect: boolean, o: OptionsDetection = OPTIONS_DETECTION,
): Evenement[] {
  const { marches, coupures } = detecterMarches(points, o);
  const dernier = points.length ? points[points.length - 1].ts : fin;
  const evenements = regrouper(apparier(marches, coupures, dernier, enDirect, o), o);
  return evenements
    .filter(e => e.debut >= debut && e.debut < fin)
    .map(e => ({ ...e, energie: Math.round(e.energie) }));
}
