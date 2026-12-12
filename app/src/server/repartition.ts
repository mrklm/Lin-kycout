// Répartition de l'énergie par couches, pour la vue en anneaux :
// catégorie → appareil → utilisations (un jour) ou jours (plusieurs jours).
// Les événements non attribués sont rangés par tranche de puissance ; le reste de la
// consommation mesurée (talon, petits appareils, marches non détectées) forme une dernière part.
// Fonction pure, testée dans test/repartition.test.ts.

import {
  FAMILLE_CATEGORIE, FAMILLES, NOMS_CATEGORIES,
  type Appareil, type Categorie, type Journal, type NoeudRepartition, type Repartition,
} from '../commun/api.ts';

const TRANCHES: { max: number; nom: string }[] = [
  { max: 300, nom: 'Moins de 300 VA' },
  { max: 1000, nom: '300 à 1 000 VA' },
  { max: 2000, nom: '1 000 à 2 000 VA' },
  { max: Infinity, nom: '2 000 VA et plus' },
];

function noeud(cle: string, nom: string, type: NoeudRepartition['type'], couleur: string | null = null): NoeudRepartition {
  return { cle, nom, type, energie: 0, couleur, enfants: [] };
}

function enfant(parent: NoeudRepartition, cle: string, creer: () => NoeudRepartition): NoeudRepartition {
  let n = parent.enfants.find(e => e.cle === cle);
  if (!n) { n = creer(); parent.enfants.push(n); }
  return n;
}

/** Totaux remontés des feuilles, enfants triés du plus gros au plus petit, arrondis au Wh. */
function finir(n: NoeudRepartition): number {
  if (n.enfants.length) n.energie = n.enfants.reduce((s, e) => s + finir(e), 0);
  n.energie = Math.round(n.energie);
  n.enfants.sort((a, b) => (a.type === 'utilisation' || a.type === 'jour' ? 0 : b.energie - a.energie));
  return n.energie;
}

export function construireRepartition(journaux: Journal[], appareils: Appareil[]): Repartition {
  const parId = new Map(appareils.map(a => [a.id, a]));
  const plusieurs = journaux.length > 1;
  const racine = noeud('racine', plusieurs ? `${journaux.length} jours` : 'Journée', 'racine');
  const parties: NoeudRepartition[] = [];   // catégories + « non attribués »
  const groupe = noeud('non-attribue', 'Non attribués', 'non-attribue');

  for (const j of journaux) {
    for (const e of j.evenements) {
      if (e.energie <= 0) continue;
      const a = e.etiquette ? parId.get(e.etiquette.appareil) : undefined;
      let parent: NoeudRepartition;
      if (a) {
        const c: Categorie = a.categorie;
        const cat = parties.find(p => p.cle === `c-${c}`)
          ?? (parties.push(noeud(`c-${c}`, NOMS_CATEGORIES[c], 'categorie', FAMILLES[FAMILLE_CATEGORIE[c]].couleurs[1])), parties[parties.length - 1]);
        parent = enfant(cat, `a-${a.id}`, () => noeud(`a-${a.id}`, a.nom, 'appareil', a.couleur));
      } else {
        const t = TRANCHES.findIndex(x => e.puissance < x.max);
        parent = enfant(groupe, `t-${t}`, () => noeud(`t-${t}`, TRANCHES[t].nom, 'tranche'));
      }
      if (plusieurs) {
        enfant(parent, `${parent.cle}-${j.jour}`, () => ({ ...noeud(`${parent.cle}-${j.jour}`, j.jour, 'jour'), jour: j.jour })).energie += e.energie;
      } else {
        parent.enfants.push({ ...noeud(`${parent.cle}-${e.debut}`, '', 'utilisation'), energie: e.energie, debut: e.debut });
      }
    }
  }
  if (groupe.enfants.length) parties.push(groupe);
  racine.enfants = parties;
  const reperee = finir(racine);

  // Consommation mesurée au compteur sur les jours qui en ont une
  const mesures = journaux.map(j => j.consoJour).filter((x): x is number => x !== null);
  const mesure = mesures.length ? Math.round(mesures.reduce((s, x) => s + x, 0) * 1000) : null;
  if (mesure !== null && mesure > reperee) {
    racine.enfants.push({ ...noeud('reste', 'Talon et petits appareils', 'reste'), energie: mesure - reperee });
    racine.energie = mesure;
  }
  return {
    de: journaux[0]?.jour ?? '',
    a: journaux[journaux.length - 1]?.jour ?? '',
    jours: journaux.length,
    mesure,
    racine,
  };
}
