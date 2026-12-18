// Tableau de bord : interroge l'API du serveur et met la page à jour.

import { construireAppareils, pastille } from './appareils.js';
import { afficherNomLogement, construireLogement } from './logement.js';
import { afficherRepartition, redessiner, type FormatsAnneaux } from './anneaux.js';
import { construireEtiquette, ouvrirEtiquette } from './etiquette.js';
import type { Conso, Direct, PlagesHc, Energie, Etat, Evenement, Jour, Journal, Mois, Plage, Profil, Repartition, SeriePuissance } from '../commun/api.js';
import { dessinerFrise, infosEvenement, type FormatsJournal } from './journal.js';
import { dessinerCirculaire, tailleFleche, type LigneCentre } from './circulaire.js';
import { afficherInfo, dessinerColonnes, dessinerCourbe, masquerInfo, type PointCourbe } from './graphiques.js';
import { construireHorloge } from './horloge.js';
import { themeStore } from './theme-store.js';
import { GROUPS, THEMES } from './themes.js';

// ---------- Formats ----------

const nb0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nb1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nb2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nb4 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const fHeure = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fHeureSec = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fJourHeure = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fJourCourt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric' });
const fJJMM = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' });
const fJourLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const fMoisCourt = new Intl.DateTimeFormat('fr-FR', { month: 'short' });
const fMoisLong = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const fDateHeure = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

const eurosCourt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
/** Coût total d'une période : énergie + part d'abonnement. */
const totalEuros = (c: Conso) => Math.round((c.cout + c.abonnement) * 100) / 100;
const kwh = (x: number) => `${(x < 10 ? nb2 : nb1).format(x)} kWh`;
const va = (x: number) => `${nb0.format(x)} VA`;
const axeVA = (v: number) => (v >= 1000 ? `${nb1.format(v / 1000).replace(',0', '')} k` : nb0.format(v));
const dateJour = (j: string) => new Date(`${j}T12:00:00`);
const dateMois = (m: string) => new Date(`${m}-15T12:00:00`);
const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function $(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Élément #${id} absent de la page`);
  return e;
}
const texte = (id: string, t: string) => { $(id).textContent = t; };

async function lire<T>(adresse: string): Promise<T> {
  const r = await fetch(adresse, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${adresse} : ${r.status}`);
  return r.json() as Promise<T>;
}

// ---------- État ----------

const PLAGES: Plage[] = ['1h', '6h', '24h', '7j', '30j'];
const LIBELLES_PLAGE: Record<Plage, string> = { '1h': '1 h', '6h': '6 h', '24h': '24 h', '7j': '7 j', '30j': '30 j' };
let plage: Plage = (PLAGES as string[]).includes(localStorage.getItem('linky.plage') ?? '')
  ? localStorage.getItem('linky.plage') as Plage : '24h';

let direct: Direct | null = null;
let serie: SeriePuissance | null = null;
let jours: Jour[] = [];
let mois: Mois[] = [];
let profil: Profil | null = null;
let energie: Energie | null = null;

type Affichage = 'complet' | 'circulaire' | 'journal' | 'repartition';
const versAffichage = (v: string | null): Affichage => (v === 'circulaire' || v === 'journal' || v === 'repartition' ? v : 'complet');
const lireAffichage = (): Affichage => {
  try { return versAffichage(localStorage.getItem('linky.affichage')); } catch { return 'complet'; }
};
let affichage: Affichage = lireAffichage();

// ---------- En direct ----------

function majDirect(d: Direct): void {
  const premiersPrix = direct === null;
  if (direct?.logement !== d.logement) afficherNomLogement(d.logement);
  direct = d;
  if (premiersPrix && jours.length) dessinerConso();   // l'historique est arrivé avant les prix
  const m = d.mesure;
  const frais = m !== null && d.maintenant - m.ts < 60_000;

  // Période tarifaire
  // LED de période tarifaire, à droite du titre
  const periode = $('periode');
  const hc = d.heuresCreuses;
  periode.hidden = !hc;   // contrat sans heures creuses : pas d'indicateur
  const etatPeriode = m ? (m.ptec.startsWith('HC') ? 'hc' : 'hp') : 'inconnue';
  periode.dataset.periode = etatPeriode;
  libellePeriode = etatPeriode === 'hc' ? 'Heures creuses en cours'
    : etatPeriode === 'hp' ? 'Heures pleines en cours' : 'Période tarifaire inconnue';
  majLibellePeriode();

  // État du capteur
  const c = d.capteur;
  const capteur = $('capteur');
  let etatCapteur: string;
  if (!c.joignable) etatCapteur = '⚠ Capteur injoignable';
  else if (c.ticMuette) etatCapteur = '⚠ Compteur non lu';
  else etatCapteur = '● En direct';
  capteur.textContent = etatCapteur;
  capteur.classList.toggle('alerte', !c.joignable || c.ticMuette);
  capteur.title = c.derniereErreur ?? (c.derniereReponse ? `Dernière réponse à ${fHeureSec.format(c.derniereReponse)}` : '');

  // Puissance
  texte('papp', frais ? nb0.format(m.papp) : '–');
  const kva = d.isousc ? d.isousc * 200 : null;  // 45 A × 200 = 9 000 VA
  texte('courant', frais ? `${m.iinst} A${d.isousc ? ` sur ${d.isousc} A souscrits` : ''}` : 'Aucune mesure récente');
  const part = frais && kva ? Math.min(100, (m.papp / kva) * 100) : 0;
  ($('jauge-rempli') as HTMLElement).style.width = `${part}%`;
  $('jauge').setAttribute('aria-valuenow', String(Math.round(part)));
  let niveau = '';
  if (frais) {
    if (m.papp >= d.seuils.alerte) niveau = '⚠ Puissance très élevée';
    else if (m.papp >= d.seuils.attention) niveau = '⚠ Puissance élevée';
    else niveau = 'Puissance normale';
    if (kva) niveau += ` · ${nb0.format(part)} % des ${nb0.format(kva / 1000)} kVA souscrits`;
  }
  texte('niveau', niveau);
  $('tuile-puissance').classList.toggle('alerte', frais && m.papp >= d.seuils.attention);

  // Aujourd'hui
  const a = d.aujourdhui;
  texte('auj-kwh', kwh(a.hp + a.hc));
  majCout('auj-cout', a);
  const detail = (c: Conso & { partiel: boolean }) => [hc ? `HP ${kwh(c.hp)} · HC ${kwh(c.hc)}` : '', c.partiel ? 'mesure incomplète' : '']
    .filter(Boolean).join(' · ');
  texte('auj-detail', detail(a));
  ($('auj-barre-hc').parentElement as HTMLElement).hidden = !hc;
  const t = a.hp + a.hc;
  ($('auj-barre-hc') as HTMLElement).style.flexGrow = String(t ? a.hc / t : 0);
  ($('auj-barre-hp') as HTMLElement).style.flexGrow = String(t ? a.hp / t : 0);

  // Hier
  if (d.hier) {
    texte('hier-kwh', kwh(d.hier.hp + d.hier.hc));
    majCout('hier-cout', d.hier);
    texte('hier-detail', detail(d.hier));
  } else {
    texte('hier-kwh', '–');
    texte('hier-cout', '');
    texte('hier-detail', 'Pas encore de données');
  }

  // Mois
  texte('mois-titre', majuscule(fMoisLong.format(d.maintenant)));
  texte('mois-kwh', kwh(d.mois.hp + d.mois.hc));
  majCout('mois-cout', d.mois);
  texte('mois-detail', d.mois.projection !== null
    ? `Projection sur le mois : ≈ ${euros.format(d.mois.projection)}`
    : 'Projection après 3 jours complets');

  dessinerVueCirculaire();
  const abo = d.prix.abonnementMensuel;
  texte('note-prix', `Coûts estimés avec les prix actuels : ${hc ? `HP ${nb4.format(d.prix.hp)} €/kWh, HC ${nb4.format(d.prix.hc)} €/kWh` : `${nb4.format(d.prix.hp)} €/kWh`} TTC`
    + (abo > 0
      ? `, abonnement ${euros.format(abo)} par mois compris (${euros.format(abo * 12 / 365)} par jour).`
      : ', abonnement non compris.')
    + ' Modifiables dans l’onglet Logement.');
}

/** Coût affiché dans une tuile : total, avec le détail énergie / abonnement en infobulle. */
function majCout(id: string, c: Conso): void {
  const e = $(id);
  e.textContent = euros.format(totalEuros(c));
  e.title = c.abonnement > 0
    ? `Énergie ${euros.format(c.cout)} + abonnement ${euros.format(c.abonnement)}`
    : 'Énergie seule (abonnement non renseigné)';
}


// ---------- Horaires des heures creuses (infobulle de l'indicateur HP / HC) ----------

let libellePeriode = 'Période tarifaire inconnue';
let plages: PlagesHc | null = null;

// espaces insécables : « 14 h 00 » ne doit pas être coupé
const heureMinute = (m: number) => `${Math.floor(m / 60)}\u00a0h\u00a0${String(m % 60).padStart(2, '0')}`;

function lignesPeriode(): string[] {
  const lignes = [libellePeriode];
  if (!plages || !plages.plages.length) {
    lignes.push('Horaires des heures creuses pas encore relevés :', 'il faut observer un changement de période.');
    return lignes;
  }
  lignes.push('Heures creuses :');
  for (const p of plages.plages) {
    lignes.push(`• ${p.debut === null ? '…' : heureMinute(p.debut)} – ${p.fin === null ? '…' : heureMinute(p.fin)}`);
  }
  if (plages.complet && plages.dureeMinutes !== null) {
    const h = Math.floor(plages.dureeMinutes / 60), m = plages.dureeMinutes % 60;
    lignes.push(`Soit ${h}\u00a0h${m ? `\u00a0${String(m).padStart(2, '0')}` : ''} par jour, le reste en heures pleines`);
  } else {
    lignes.push('Relevé en cours (« … » : pas encore observé)');
  }
  const j = plages.joursObserves;
  lignes.push(`D'après les changements de période des ${j < 1 ? 'dernières heures' : `${nb0.format(Math.min(14, Math.ceil(j)))} derniers jours`}`);
  return lignes;
}

function majLibellePeriode(): void {
  $('periode').setAttribute('aria-label', lignesPeriode().join('. '));
}

async function majPlages(): Promise<void> {
  plages = await lire<PlagesHc>('/api/plages');
  majLibellePeriode();
}

function construirePeriode(): void {
  const periode = $('periode');
  let affichee = false;   // l'infobulle actuelle est celle de l'indicateur
  const montrer = (x: number, y: number) => { affichee = true; afficherInfo(lignesPeriode(), x, y); };
  periode.addEventListener('pointerenter', ev => montrer(ev.clientX, ev.clientY + 12));
  periode.addEventListener('pointermove', ev => montrer(ev.clientX, ev.clientY + 12));
  periode.addEventListener('pointerdown', ev => montrer(ev.clientX, ev.clientY + 12));   // téléphone : au toucher
  // au toucher, le doigt levé « quitte » l'élément : l'infobulle reste jusqu'au prochain toucher ailleurs
  periode.addEventListener('pointerleave', ev => { if (ev.pointerType !== 'touch') { affichee = false; masquerInfo(); } });
  // phase de capture : passe avant les graphiques, qui peuvent ensuite afficher leur propre infobulle
  document.addEventListener('pointerdown', ev => {
    if (affichee && !periode.contains(ev.target as Node)) { affichee = false; masquerInfo(); }
  }, { capture: true });
  periode.addEventListener('focus', () => {
    const r = periode.getBoundingClientRect();
    montrer(r.left, r.bottom + 6);
  });
  periode.addEventListener('blur', () => { if (affichee) { affichee = false; masquerInfo(); } });
}

// ---------- Vue circulaire ----------

const fHeureCourte = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

// Pages du centre, choisies avec les boutons ◁ ▷ (ou en glissant le doigt)
type PageCentre = 'maintenant' | 'jours' | 'mois' | 'cout' | 'appareil' | 'pic' | 'talon' | 'bascule';
const PAGES_CENTRE: PageCentre[] = ['maintenant', 'jours', 'mois', 'cout', 'appareil', 'pic', 'talon', 'bascule'];
const NOMS_PAGES: Record<PageCentre, string> = {
  maintenant: 'En ce moment et aujourd’hui', jours: 'Aujourd’hui et hier', mois: 'Ce mois-ci', cout: 'Coût en ce moment',
  appareil: 'Appareil en marche', pic: 'Pic du jour', talon: 'Talon de nuit', bascule: 'Prochain changement de période',
};
let pageCentre: PageCentre = (() => {
  try {
    const v = localStorage.getItem('linky.centre');
    return (PAGES_CENTRE as string[]).includes(v ?? '') ? v as PageCentre : 'maintenant';
  } catch { return 'maintenant'; }
})();
let journalDuJour: Journal | null = null;   // pour la page « Appareil en marche »

/** Pages proposées : sans heures creuses, pas de prochain changement de période. */
const pagesCentre = (): PageCentre[] => PAGES_CENTRE.filter(p => p !== 'bascule' || direct?.heuresCreuses !== false);

function changerPageCentre(sens: number): void {
  const pages = pagesCentre();
  const i = Math.max(0, pages.indexOf(pageCentre));
  pageCentre = pages[(i + sens + pages.length) % pages.length];
  try { localStorage.setItem('linky.centre', pageCentre); } catch { /* stockage indisponible */ }
  texte('centre-annonce', NOMS_PAGES[pageCentre]);
  dessinerVueCirculaire();
  if (pageCentre === 'appareil') void majJournalDuJour().catch(signalerErreur);
}

const dureeCourte = (ms: number) => {
  const min = Math.max(0, Math.round(ms / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
};
const ecartPourcent = (a: number, b: number) => {
  if (b <= 0) return '';
  const e = Math.round(((a - b) / b) * 100);
  return e === 0 ? 'identique' : `${e > 0 ? '+' : '−'}${nb0.format(Math.abs(e))} %`;
};
/** Prix moyen d'un kWh consommé en continu (talon) : HP et HC au prorata de leur durée. */
function prixMoyen(d: Direct): number {
  if (!d.heuresCreuses) return d.prix.hp;
  const hcMin = plages?.complet && plages.dureeMinutes !== null ? plages.dureeMinutes : 480;
  return (d.prix.hp * (1440 - hcMin) + d.prix.hc * hcMin) / 1440;
}

/** Prochain changement de période d'après les horaires relevés (minutes depuis minuit) ; null si inconnus. */
function prochaineBascule(maintenant: number): { vers: 'HP' | 'HC'; minutes: number; dans: number } | null {
  if (!plages?.complet || !plages.plages.length) return null;
  const d = new Date(maintenant);
  const m = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  const delai = (x: number) => ((x - m) % 1440 + 1440) % 1440 || 1440;
  let meilleur: { vers: 'HP' | 'HC'; minutes: number; dans: number } | null = null;
  for (const p of plages.plages) {
    for (const [vers, minutes] of [['HC', p.debut], ['HP', p.fin]] as const) {
      if (minutes === null) continue;
      const dans = delai(minutes);
      if (!meilleur || dans < meilleur.dans) meilleur = { vers, minutes, dans };
    }
  }
  return meilleur;
}

function lignesCentre(d: Direct, papp: number | null): LigneCentre[] {
  const hc = d.heuresCreuses;
  const hphc = (c: Conso): LigneCentre[] => hc ? [{ style: 'hphc', hp: kwh(c.hp), hc: kwh(c.hc) }] : [];
  const bilan = (c: Conso) => `${kwh(c.hp + c.hc)} · ${euros.format(totalEuros(c))}`;
  const enHc = d.mesure?.ptec.startsWith('HC') ?? false;
  switch (pageCentre) {
    case 'jours': {
      const a = d.aujourdhui, h = d.hierMemeHeure;
      const lignes: LigneCentre[] = [
        { style: 'libelle', texte: 'Aujourd’hui' },
        { style: 'detail', texte: bilan(a) },
        { style: 'espace' },
        { style: 'libelle', texte: `Hier jusqu’à ${fHeure.format(d.maintenant)}` },
        { style: 'detail', texte: h ? bilan(h) : '–' },
      ];
      if (h) lignes.push({ style: 'libelle', texte: `${ecartPourcent(a.hp + a.hc, h.hp + h.hc)} par rapport à hier` });
      if (d.hier) lignes.push({ style: 'espace' }, { style: 'libelle', texte: `Hier en entier : ${bilan(d.hier)}` });
      return lignes;
    }
    case 'mois': {
      const m = d.mois;
      return [
        { style: 'libelle', texte: majuscule(fMoisLong.format(d.maintenant)) },
        { style: 'detail', texte: bilan(m) },
        ...hphc(m),
        { style: 'espace' },
        { style: 'libelle', texte: m.projection !== null ? `Fin du mois ≈ ${euros.format(m.projection)}` : 'Projection après 3 jours complets' },
      ];
    }
    case 'cout': {
      if (papp === null) return [{ style: 'libelle', texte: 'Coût en ce moment' }, { style: 'valeur', texte: '–' }, { style: 'libelle', texte: 'aucune mesure récente' }];
      const prix = hc && enHc ? d.prix.hc : d.prix.hp;
      const parHeure = (papp / 1000) * prix;
      return [
        { style: 'libelle', texte: 'Coût en ce moment' },
        { style: 'valeur', texte: euros.format(parHeure) },
        { style: 'libelle', texte: `par heure, pour ${va(papp)}` },
        { style: 'espace' },
        { style: 'libelle', texte: `soit ≈ ${euros.format(parHeure * 24)} sur 24 h` },
        { style: 'libelle', texte: `${hc ? (enHc ? 'HC' : 'HP') + ' · ' : ''}${nb4.format(prix)} €/kWh` },
      ];
    }
    case 'appareil': {
      if (!journalDuJour) return [{ style: 'libelle', texte: 'Appareil en marche' }, { style: 'detail', texte: 'Chargement…' }];
      const nom = (e: Evenement) => e.etiquette ? `${e.etiquette.nom}${e.etiquette.auto ? ' ?' : ''}` : 'Appareil non identifié';
      const enCours = journalDuJour.evenements.filter(e => e.enCours).sort((a, b) => b.puissance - a.puissance);
      if (enCours.length) {
        const e = enCours[0];
        const lignes: LigneCentre[] = [
          { style: 'libelle', texte: enCours.length > 1 ? `En marche (${enCours.length})` : 'En marche' },
          { style: 'detail', texte: nom(e) },
          { style: 'libelle', texte: `${va(e.puissance)} depuis ${dureeCourte(d.maintenant - e.debut)}` },
        ];
        const autres = enCours.slice(1);
        if (autres.length) {
          const noms = [...new Set(autres.filter(a => a.etiquette).map(nom))];
          const inconnus = autres.filter(a => !a.etiquette).length;
          const parts = [...noms.slice(0, 2), ...(inconnus ? [`${inconnus} non identifié${inconnus > 1 ? 's' : ''}`] : [])];
          lignes.push({ style: 'libelle', texte: `et aussi : ${parts.join(', ')}${noms.length > 2 ? '…' : ''}` });
        }
        return lignes;
      }
      const dernier = [...journalDuJour.evenements].sort((a, b) => b.fin - a.fin)[0];
      return [
        { style: 'libelle', texte: 'Appareil en marche' },
        { style: 'detail', texte: 'Aucun détecté' },
        ...(dernier ? [
          { style: 'espace' } as const,
          { style: 'libelle', texte: 'Dernier arrêté' } as const,
          { style: 'detail', texte: nom(dernier) } as const,
          { style: 'libelle', texte: `à ${fHeure.format(dernier.fin)} · ${va(dernier.puissance)}` } as const,
        ] : []),
      ];
    }
    case 'pic': {
      const p = d.pic;
      const kva = d.isousc ? d.isousc * 200 : null;
      return [
        { style: 'libelle', texte: 'Pic du jour' },
        { style: 'valeur', texte: p ? nb0.format(p.va) : '–', unite: p ? 'VA' : undefined },
        { style: 'libelle', texte: p ? `à ${fHeure.format(p.ts)}` : 'pas encore de mesure' },
        ...(p && kva ? [{ style: 'espace' } as const, { style: 'libelle', texte: `${nb0.format((p.va / kva) * 100)} % des ${nb0.format(kva / 1000)} kVA souscrits` } as const] : []),
      ];
    }
    case 'talon': {
      const t = d.talon;
      if (!t) return [{ style: 'libelle', texte: 'Talon de nuit' }, { style: 'valeur', texte: '–' }, { style: 'libelle', texte: 'mesuré entre 1 h et 5 h' }];
      const kwhAn = (t.va * 24 * 365) / 1000;
      return [
        { style: 'libelle', texte: t.jour === aujourdhuiLocal() ? 'Talon de cette nuit' : 'Talon de la nuit dernière' },
        { style: 'valeur', texte: nb0.format(t.va), unite: 'VA' },
        { style: 'libelle', texte: 'en permanence' },
        { style: 'espace' },
        { style: 'libelle', texte: `≈ ${nb0.format(kwhAn)} kWh par an` },
        { style: 'detail', texte: `≈ ${nb0.format(kwhAn * prixMoyen(d))} € par an` },
      ];
    }
    case 'bascule': {
      const b = prochaineBascule(d.maintenant);
      const actuelle = d.mesure ? (enHc ? 'Heures creuses' : 'Heures pleines') : 'Période inconnue';
      if (!b) return [{ style: 'libelle', texte: `${actuelle} en cours` }, { style: 'espace' }, { style: 'libelle', texte: 'Horaires des heures creuses' }, { style: 'libelle', texte: 'pas encore tous relevés' }];
      return [
        { style: 'libelle', texte: `${actuelle} en cours` },
        { style: 'libelle', texte: b.vers === 'HC' ? 'Heures creuses dans' : 'Heures pleines dans' },
        { style: 'valeur', texte: dureeCourte(b.dans * 60_000) },
        { style: 'libelle', texte: `à ${heureMinute(b.minutes)}` },
      ];
    }
    default: {
      const a = d.aujourdhui;
      return [
        { style: 'libelle', texte: 'En ce moment', echelle: 4 / 3 },
        { style: 'valeur', texte: papp === null ? '–' : nb0.format(papp), unite: papp === null ? undefined : 'VA' },
        { style: 'espace', echelle: 1 },
        { style: 'libelle', texte: 'Aujourd’hui', echelle: 4 / 3 },
        { style: 'detail', texte: bilan(a), echelle: 1.2 },
        ...hphc(a).map(l => ({ ...l, echelle: 0.85 })),
        { style: 'espace', echelle: 2 },   // blanc final : le bloc « Aujourd'hui » remonte
      ];
    }
  }
}

function dessinerVueCirculaire(): void {
  if (affichage !== 'circulaire' || !energie || !direct) return;
  const m = direct.mesure;
  const frais = m !== null && direct.maintenant - m.ts < 60_000;
  const pages = pagesCentre();
  if (!pages.includes(pageCentre)) pageCentre = 'maintenant';
  const zone = $('g-circulaire');
  // boutons ◁ ▷ de part et d'autre du centre s'il est assez grand, sinon dans les coins du bas
  const dedans = zone.classList.contains('fleches-dedans');
  const r = dessinerCirculaire(zone, {
    energie,
    jour: direct.aujourdhui,
    centre: lignesCentre(direct, frais && m ? m.papp : null),
    flechesDedans: dedans,
    formats: {
      heure: t => fHeureCourte.format(t),
      wh: x => (x >= 1000 ? `${nb1.format(x / 1000)} kWh` : `${nb0.format(x)} Wh`),
      kwh,
      euros: x => euros.format(x),
      nombre: x => nb0.format(x),
    },
  });
  if (r === null) return;
  zone.style.setProperty('--r-centre', `${r}px`);
  zone.style.setProperty('--fleche', `${tailleFleche(r)}px`);
  if ((r >= 85) !== dedans) {
    zone.classList.toggle('fleches-dedans', r >= 85);
    dessinerVueCirculaire();   // la largeur disponible pour le texte change
  }
}

function construireCentre(): void {
  $('centre-precedent').addEventListener('click', () => changerPageCentre(-1));
  $('centre-suivant').addEventListener('click', () => changerPageCentre(1));
  // téléphone, tablette : glisser le doigt vers la gauche ou la droite
  const zone = $('g-circulaire');
  let depart: { x: number; y: number } | null = null;
  zone.addEventListener('pointerdown', ev => { depart = ev.pointerType === 'mouse' ? null : { x: ev.clientX, y: ev.clientY }; });
  zone.addEventListener('pointerup', ev => {
    if (!depart) return;
    const dx = ev.clientX - depart.x, dy = ev.clientY - depart.y;
    depart = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) changerPageCentre(dx < 0 ? 1 : -1);
  });
  zone.addEventListener('pointercancel', () => { depart = null; });
}

async function majJournalDuJour(): Promise<void> {
  if (affichage !== 'circulaire' || pageCentre !== 'appareil') return;
  journalDuJour = await lire<Journal>(`/api/evenements?jour=${aujourdhuiLocal()}`);
  dessinerVueCirculaire();
}

async function majEnergie(): Promise<void> {
  if (affichage !== 'circulaire') return;
  energie = await lire<Energie>('/api/energie');
  dessinerVueCirculaire();
}

// ---------- Courbe de puissance ----------


function dessinerPuissance(): void {
  if (!serie) return;
  const s = serie;
  const brut = s.plage === '1h';
  const axeT = (t: number) => (s.plage === '7j' ? fJourCourt.format(t) : s.plage === '30j' ? fJJMM.format(t) : fHeure.format(t));
  dessinerCourbe($('g-puissance'), {
    points: s.points.map(p => ({ t: p.t, v: p.moy, ...(brut ? {} : { min: p.min, max: p.max }) })),
    pas: s.pas, de: s.de, a: s.a,
    references: direct ? [
      { valeur: direct.seuils.attention, libelle: `seuil d'attention ${va(direct.seuils.attention)}` },
      { valeur: direct.seuils.alerte, libelle: `seuil d'alerte ${va(direct.seuils.alerte)}` },
    ] : [],
    formatAxeT: axeT,
    formatAxeV: axeVA,
    infos: (p: PointCourbe) => brut
      ? [fJourHeure.format(p.t), va(p.v)]
      : [fJourHeure.format(p.t), `Moyenne : ${va(p.v)}`, `Min – max : ${nb0.format(p.min ?? p.v)} – ${va(p.max ?? p.v)}`],
    vide: 'Aucune mesure sur cette période. La collecte démarre dès que le capteur répond.',
  });
}

async function majPuissance(): Promise<void> {
  serie = await lire<SeriePuissance>(`/api/puissance?plage=${plage}`);
  dessinerPuissance();
}

function construireOnglets(): void {
  const zone = $('onglets');
  for (const p of PLAGES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = LIBELLES_PLAGE[p];
    b.setAttribute('aria-pressed', String(p === plage));
    b.addEventListener('click', () => {
      plage = p;
      try { localStorage.setItem('linky.plage', p); } catch { /* stockage indisponible */ }
      for (const autre of zone.querySelectorAll('button')) autre.setAttribute('aria-pressed', String(autre === b));
      void majPuissance().catch(signalerErreur);
    });
    zone.appendChild(b);
  }
}

// ---------- Historique ----------

function ligneTableau(cellules: string[]): HTMLTableRowElement {
  const tr = document.createElement('tr');
  for (const c of cellules) {
    const td = document.createElement('td');
    td.textContent = c;
    tr.appendChild(td);
  }
  return tr;
}

type VueConso = 'jours' | 'mois' | 'heures';
let vueConso: VueConso = (() => {
  try {
    const v = localStorage.getItem('linky.conso');
    return v === 'mois' || v === 'heures' ? v : 'jours';
  } catch { return 'jours'; }
})();

function enTete(colonnes: string[]): HTMLTableRowElement {
  const tr = document.createElement('tr');
  for (const c of colonnes) {
    const th = document.createElement('th');
    th.textContent = c;
    tr.appendChild(th);
  }
  return tr;
}

/** Carte « Consommation » : par jour, par mois ou par heure selon la liste déroulante. */
function dessinerConso(): void {
  const zone = $('g-conso');
  $('unite-conso').hidden = vueConso === 'heures';

  const prix = direct?.prix ?? { hp: 0, hc: 0, abonnementMensuel: 0 };
  const avecAbo = prix.abonnementMensuel > 0;
  const enEuros = uniteConso === 'euros';

  /** Segments d'une colonne (de bas en haut) : HC, HP, et l'abonnement en euros. */
  const valeurs = (c: Conso) => (enEuros ? [c.hc * prix.hc, c.hp * prix.hp, c.abonnement] : [c.hc, c.hp]);
  const detail = (c: Conso) => [
    `Heures pleines : ${kwh(c.hp)} · ${euros.format(c.hp * prix.hp)}`,
    `Heures creuses : ${kwh(c.hc)} · ${euros.format(c.hc * prix.hc)}`,
    ...(avecAbo ? [`Abonnement : ${euros.format(c.abonnement)}`] : []),
    `Total : ${kwh(c.hp + c.hc)} · ${euros.format(totalEuros(c))}`,
  ];
  const optionsUnite = {
    classes: ['serie-hc', 'serie-hp', 'serie-abo'],
    formatAxeV: enEuros ? (v: number) => `${eurosCourt.format(v)} €` : (v: number) => nb0.format(v),
  };
  /** Colonnes de coût du tableau : détail énergie / abonnement si l'abonnement est renseigné. */
  const tetesCout = avecAbo ? ['Énergie', 'Abonnement', 'Total €'] : ['Coût'];
  const cellulesCout = (c: Conso) => (avecAbo
    ? [euros.format(c.cout), euros.format(c.abonnement), euros.format(totalEuros(c))]
    : [euros.format(c.cout)]);

  if (vueConso === 'jours') {
    dessinerColonnes(zone, {
      colonnes: jours.map(j => ({
        libelle: fJJMM.format(dateJour(j.jour)),
        valeurs: valeurs(j),
        partiel: j.partiel,
        infos: [majuscule(fJourLong.format(dateJour(j.jour))) + (j.partiel ? ' (incomplet)' : ''), ...detail(j)],
      })),
      ...optionsUnite,
      vide: 'Aucune journée enregistrée pour le moment.',
    });
    $('tete-conso').replaceChildren(enTete(['Jour', 'HP (kWh)', 'HC (kWh)', 'Total (kWh)', ...tetesCout, 'Talon (VA)']));
    $('tab-conso').replaceChildren(...jours.slice().reverse().map(j => ligneTableau([
      fJJMM.format(dateJour(j.jour)) + (j.partiel ? ' *' : ''),
      nb2.format(j.hp), nb2.format(j.hc), nb2.format(j.hp + j.hc), ...cellulesCout(j),
      j.talon === null ? '–' : nb0.format(j.talon),
    ])));
    texte('note-conso', '* journée incomplète');
  } else if (vueConso === 'mois') {
    dessinerColonnes(zone, {
      colonnes: mois.map(m => ({
        libelle: fMoisCourt.format(dateMois(m.mois)),
        valeurs: valeurs(m),
        partiel: m.partiel,
        infos: [majuscule(fMoisLong.format(dateMois(m.mois))) + (m.partiel ? ` (${m.jours} j mesurés)` : ''), ...detail(m)],
      })),
      ...optionsUnite,
      vide: 'Aucun mois enregistré pour le moment.',
    });
    $('tete-conso').replaceChildren(enTete(['Mois', 'HP (kWh)', 'HC (kWh)', 'Total (kWh)', ...tetesCout, 'Jours']));
    $('tab-conso').replaceChildren(...mois.slice().reverse().map(m => ligneTableau([
      majuscule(fMoisLong.format(dateMois(m.mois))) + (m.partiel ? ' *' : ''),
      nb1.format(m.hp), nb1.format(m.hc), nb1.format(m.hp + m.hc), ...cellulesCout(m), String(m.jours),
    ])));
    texte('note-conso', avecAbo ? '* mois incomplet · abonnement compté pour les jours mesurés' : '* mois incomplet');
  } else {
    const heures = profil?.heures ?? [];
    dessinerColonnes(zone, {
      colonnes: heures.every(h => h === null) ? [] : heures.map((v, h) => ({
        libelle: `${h} h`,
        valeurs: [v ?? 0],
        infos: [`De ${h} h à ${h + 1} h`, v === null ? 'Pas de mesure' : `Puissance moyenne : ${va(v)}`],
      })),
      classes: ['serie-ligne'],
      formatAxeV: axeVA,
      vide: 'Pas encore assez de mesures.',
    });
    $('tete-conso').replaceChildren(enTete(['Heure', 'Puissance moyenne (VA)']));
    $('tab-conso').replaceChildren(...heures.map((v, h) => ligneTableau([`${h} h – ${h + 1} h`, v === null ? '–' : nb0.format(v)])));
    texte('note-conso', '');
  }
}

type UniteConso = 'kwh' | 'euros';
let uniteConso: UniteConso = (() => {
  try { return localStorage.getItem('linky.unite') === 'euros' ? 'euros' : 'kwh'; } catch { return 'kwh'; }
})();

function construireChoixConso(): void {
  const boutons = [...document.querySelectorAll<HTMLButtonElement>('#unite-conso button')];
  const marquer = () => { for (const b of boutons) b.setAttribute('aria-pressed', String(b.dataset.unite === uniteConso)); };
  marquer();
  for (const b of boutons) {
    b.addEventListener('click', () => {
      uniteConso = b.dataset.unite === 'euros' ? 'euros' : 'kwh';
      try { localStorage.setItem('linky.unite', uniteConso); } catch { /* stockage indisponible */ }
      marquer();
      dessinerConso();
    });
  }
  const select = $('choix-conso') as HTMLSelectElement;
  select.value = vueConso;
  select.addEventListener('change', () => {
    vueConso = select.value === 'mois' || select.value === 'heures' ? select.value : 'jours';
    try { localStorage.setItem('linky.conso', vueConso); } catch { /* stockage indisponible */ }
    dessinerConso();
  });
}

function dessinerTalon(): void {
  const avecTalon = jours.filter(j => j.talon !== null);
  const points = avecTalon.map(j => ({ t: dateJour(j.jour).getTime(), v: j.talon as number }));
  const jour = 86_400_000;
  dessinerCourbe($('g-talon'), {
    points,
    pas: jour,
    de: points.length ? points[0].t - jour / 2 : 0,
    a: points.length ? points[points.length - 1].t + jour / 2 : 1,
    formatAxeT: t => fJJMM.format(t),
    formatAxeV: axeVA,
    infos: p => [majuscule(fJourLong.format(p.t)), `Talon : ${va(p.v)}`],
    vide: 'Le talon se mesure entre 1 h et 5 h du matin.',
    marqueurs: points.length <= 40,
  });

  // Tuile : dernière nuit terminée (après 5 h) ou nuit en cours
  const heure = new Date().getHours();
  const termine = avecTalon.filter(j => j.jour !== jours[jours.length - 1]?.jour || heure >= 5);
  const dernier = termine[termine.length - 1];
  texte('talon-va', dernier ? va(dernier.talon as number) : '–');
  const moyenne = avecTalon.length ? avecTalon.reduce((s, j) => s + (j.talon as number), 0) / avecTalon.length : null;
  texte('talon-detail', dernier
    ? `Nuit du ${fJJMM.format(dateJour(dernier.jour))}${moyenne !== null && avecTalon.length > 1 ? ` · moyenne ${va(moyenne)}` : ''}`
    : 'Mesuré entre 1 h et 5 h du matin');
}

async function majHistorique(): Promise<void> {
  [jours, mois, profil] = await Promise.all([
    lire<Jour[]>('/api/jours?n=30'),
    lire<Mois[]>('/api/mois?n=12'),
    lire<Profil>('/api/profil?jours=30'),
  ]);
  dessinerConso();
  dessinerTalon();
}

// ---------- Diagnostic ----------

function octets(n: number): string {
  if (n < 1024 * 1024) return `${nb0.format(n / 1024)} Ko`;
  if (n < 1024 ** 3) return `${nb1.format(n / 1024 ** 2)} Mo`;
  return `${nb2.format(n / 1024 ** 3)} Go`;
}

async function majDiagnostic(): Promise<void> {
  const e = await lire<Etat>('/api/etat');
  $('version-app').textContent = `v${e.version}`;
  const c = direct?.capteur;
  const lignes: [string, string][] = [
    ['Capteur', c?.url ?? '–'],
    ['Option tarifaire du compteur', c?.optarif ? (c.optarif.startsWith('BASE') ? 'Base (prix unique)' : c.optarif.startsWith('HC') ? 'Heures creuses' : c.optarif) : 'inconnue (firmware antérieur à la 0.20.0)'],
    ['Dernière réponse', c?.derniereReponse ? fDateHeure.format(c.derniereReponse) : 'jamais'],
    ['Erreur', c?.derniereErreur ?? 'aucune'],
    ['Dernier trou de collecte comblé', c?.rattrapage
      ? `${fDateHeure.format(c.rattrapage.de)} → ${fHeure.format(c.rattrapage.a)} : ${nb0.format(c.rattrapage.minutes)} min retrouvée${c.rattrapage.minutes > 1 ? 's' : ''} dans l’ESP32`
      : 'aucun depuis le démarrage'],
    ['Lignes TIC valides (ESP32)', c?.lignesOk === null || c?.lignesOk === undefined ? '–' : nb0.format(c.lignesOk)],
    ['Erreurs TIC (ESP32)', c?.erreursTic === null || c?.erreursTic === undefined ? '–' : nb0.format(c.erreursTic)],
    ['Interrogation', `toutes les ${e.intervalleSecondes} s`],
    ['Mesures brutes en base', nb0.format(e.nbMesures)],
    ['Minutes agrégées', nb0.format(e.nbMinutes)],
    ['Première donnée', e.premiere ? fDateHeure.format(e.premiere) : '–'],
    ['Taille de la base', octets(e.tailleOctets)],
    ['Conservation des mesures brutes', e.retentionJours > 0 ? `${e.retentionJours} jours` : 'illimitée'],
    ['Version', `${e.version}, démarrée le ${fDateHeure.format(e.demarrage)}`],
  ];
  $('diagnostic').replaceChildren(...lignes.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
}

// ---------- Apparence ----------

function construireSelecteurTheme(): void {
  const select = $('theme-select') as HTMLSelectElement;
  for (const groupe of GROUPS) {
    const og = document.createElement('optgroup');
    og.label = groupe;
    for (const t of THEMES.filter(t => t.group === groupe)) og.appendChild(new Option(t.name, t.name));
    select.appendChild(og);
  }
  const synchroniser = () => {
    const { theme, storageUnavailable } = themeStore.getSnapshot();
    select.value = theme.name;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.colors.BG);
    texte('theme-message', storageUnavailable ? 'Le thème ne peut pas être mémorisé sur cet appareil.' : '');
  };
  themeStore.subscribe(synchroniser);
  select.addEventListener('change', () => themeStore.select(select.value));
  synchroniser();
}

// ---------- Journal des événements ----------

const aujourdhuiLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const decalerJour = (jour: string, n: number): string => {
  const d = new Date(`${jour}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

let jourJournal = aujourdhuiLocal();
let journal: Journal | null = null;

const formatsJournal: FormatsJournal = {
  heure: t => fHeure.format(t),
  duree: ms => {
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} s`;
    const min = Math.round(s / 60);
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
  },
  va,
  energie: wh => (wh >= 1000 ? `${nb2.format(wh / 1000)} kWh` : `${nb0.format(wh)} Wh`),
};

function evenementsFiltres(): Evenement[] {
  if (!journal) return [];
  const min = Number(($('journal-filtre') as HTMLSelectElement).value) || 0;
  const tri = ($('journal-tri') as HTMLSelectElement).value;
  const liste = journal.evenements.filter(e => e.puissance >= min);
  if (tri === 'energie') liste.sort((a, b) => b.energie - a.energie);
  else if (tri === 'puissance') liste.sort((a, b) => b.puissance - a.puissance);
  return liste;
}

function dessinerJournal(): void {
  if (!journal) return;
  const j = journal;
  const liste = evenementsFiltres();
  dessinerFrise($('g-journal'), j, liste, formatsJournal, attribuer);

  const identifie = liste.reduce((s, e) => s + e.energie, 0) / 1000;
  let resume = `${liste.length} événement${liste.length > 1 ? 's' : ''} · ≈ ${kwh(identifie)} repérés`;
  if (j.consoJour !== null && j.consoJour > 0) {
    resume += ` sur ${kwh(j.consoJour)} consommés (${nb0.format(Math.min(100, (identifie / j.consoJour) * 100))} %) ; le reste : talon et petits appareils`;
  }
  if (j.nbMesures === 0) resume = 'Aucune mesure brute enregistrée ce jour-là.';
  texte('journal-resume', resume);

  $('tab-journal').replaceChildren(...liste.map(e => {
    const tr = ligneTableau([
      fHeure.format(e.debut),
      e.enCours ? '–' : fHeure.format(e.fin),
      va(e.puissance),
      formatsJournal.duree(e.duree),
      String(e.cycles),
      formatsJournal.energie(e.energie),
    ]);
    if (e.enCours) tr.classList.add('en-cours');
    tr.title = infosEvenement(e, formatsJournal).join('\n');
    const td = document.createElement('td');
    const b = document.createElement('button');
    b.type = 'button';
    const et = e.etiquette;
    b.className = !et ? 'quoi bascule' : et.auto ? 'quoi bascule appareil-nom auto' : 'quoi bascule appareil-nom';
    const nom = et ? `${et.nom}${et.auto ? ' ?' : ''}` : 'C’est quoi ?';
    if (et?.couleur) b.replaceChildren(pastille(et.couleur), nom);
    else b.textContent = nom;
    b.setAttribute('aria-label', !et
      ? `Attribuer l’événement de ${fHeure.format(e.debut)} à un appareil`
      : et.auto
        ? `Probablement ${et.nom} (reconnu automatiquement) : confirmer ou corriger l’événement de ${fHeure.format(e.debut)}`
        : `${et.nom} : modifier l’attribution de l’événement de ${fHeure.format(e.debut)}`);
    if (et?.auto) b.title = 'Reconnu automatiquement : cliquez pour confirmer ou corriger';
    b.addEventListener('click', () => attribuer(e));
    td.append(b);
    tr.append(td);
    return tr;
  }));
}

function attribuer(e: Evenement): void {
  const description = `${fHeure.format(e.debut)} → ${e.enCours ? 'en cours' : fHeure.format(e.fin)} · ${va(e.puissance)} · `
    + `${formatsJournal.duree(e.duree)}${e.cycles > 1 ? ` en ${e.cycles} cycles` : ''} · ≈ ${formatsJournal.energie(e.energie)}`;
  void ouvrirEtiquette(e, description).catch(signalerErreur);
}

async function majJournal(): Promise<void> {
  if (affichage !== 'journal') return;
  journal = await lire<Journal>(`/api/evenements?jour=${jourJournal}`);
  dessinerJournal();
}

function construireJournal(): void {
  const champ = $('journal-jour') as HTMLInputElement;
  const suivant = $('journal-suivant') as HTMLButtonElement;
  const changer = (jour: string) => {
    const auj = aujourdhuiLocal();
    jourJournal = jour > auj ? auj : jour;
    champ.value = jourJournal;
    champ.max = auj;
    suivant.disabled = jourJournal >= auj;
    void majJournal().catch(signalerErreur);
  };
  champ.value = jourJournal;
  champ.max = jourJournal;
  suivant.disabled = true;
  champ.addEventListener('change', () => { if (champ.value) changer(champ.value); });
  $('journal-precedent').addEventListener('click', () => changer(decalerJour(jourJournal, -1)));
  suivant.addEventListener('click', () => changer(decalerJour(jourJournal, 1)));
  $('journal-filtre').addEventListener('change', dessinerJournal);
  $('journal-tri').addEventListener('change', dessinerJournal);
}

// ---------- Répartition par appareil (anneaux) ----------

let jourRepartition = aujourdhuiLocal();
let repartition: Repartition | null = null;
const fJourMois = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const joursRepartition = () => Number(($('rep-jours') as HTMLSelectElement).value) || 1;
const formatsAnneaux: FormatsAnneaux = {
  energie: wh => (wh >= 1000 ? `${nb2.format(wh / 1000)} kWh` : `${nb0.format(wh)} Wh`),
  heure: t => fHeure.format(t),
  jour: j => fJourMois.format(new Date(`${j}T12:00:00`)),
  periode: r => (r.jours > 1
    ? `${fJourMois.format(new Date(`${r.de}T12:00:00`))} → ${fJourMois.format(new Date(`${r.a}T12:00:00`))}`
    : r.a === aujourdhuiLocal() ? 'Aujourd’hui' : fJourMois.format(new Date(`${r.a}T12:00:00`))),
};

function dessinerRepartition(): void {
  if (affichage === 'repartition' && repartition) redessiner();
}

async function majRepartition(): Promise<void> {
  if (affichage !== 'repartition') return;
  repartition = await lire<Repartition>(`/api/repartition?jour=${jourRepartition}&jours=${joursRepartition()}`);
  afficherRepartition($('g-repartition'), $('anneaux-liste'), repartition, formatsAnneaux);
}

function construireRepartition(): void {
  const champ = $('rep-jour') as HTMLInputElement;
  const suivant = $('rep-suivant') as HTMLButtonElement;
  const changer = (jour: string) => {
    const auj = aujourdhuiLocal();
    jourRepartition = jour > auj ? auj : jour;
    champ.value = jourRepartition;
    champ.max = auj;
    suivant.disabled = jourRepartition >= auj;
    void majRepartition().catch(signalerErreur);
  };
  champ.value = jourRepartition;
  champ.max = jourRepartition;
  suivant.disabled = true;
  champ.addEventListener('change', () => { if (champ.value) changer(champ.value); });
  $('rep-precedent').addEventListener('click', () => changer(decalerJour(jourRepartition, -joursRepartition())));
  suivant.addEventListener('click', () => changer(decalerJour(jourRepartition, joursRepartition())));
  $('rep-jours').addEventListener('change', () => void majRepartition().catch(signalerErreur));
}

// ---------- Vue circulaire : récapitulatif masquable ----------

function appliquerRecap(masque: boolean): void {
  $('principal').classList.toggle('sans-recap', masque);
  const b = $('bouton-recap');
  b.textContent = masque ? '◂' : '▸';
  b.setAttribute('aria-pressed', String(masque));
  const libelle = masque ? 'Afficher le récapitulatif' : 'Masquer le récapitulatif';
  b.title = libelle;
  b.setAttribute('aria-label', libelle);
}

// Mode tablette : décoché par défaut, mémorisé dans le navigateur (classe « tablette » sur <html>)
function construireModeTablette(): void {
  const caseTablette = $('mode-tablette') as HTMLInputElement;
  let actif = false;
  try { actif = localStorage.getItem('linky.tablette') === 'oui'; } catch { /* stockage indisponible */ }
  caseTablette.checked = actif;
  document.documentElement.classList.toggle('tablette', actif);
  caseTablette.addEventListener('change', () => {
    document.documentElement.classList.toggle('tablette', caseTablette.checked);
    try { localStorage.setItem('linky.tablette', caseTablette.checked ? 'oui' : 'non'); } catch { /* stockage indisponible */ }
    requestAnimationFrame(dessinerTout);   // les graphiques lisent --zoom au moment du dessin
  });
}

// Journal : le graphique peut être réduit pour laisser toute la place à la liste (mémorisé)
function appliquerGraphiqueJournal(replie: boolean): void {
  $('g-journal').hidden = replie;
  $('carte-journal').classList.toggle('graphique-replie', replie);
  const b = $('journal-graphique');
  b.textContent = replie ? 'Graphique ▾' : 'Graphique ▴';
  b.setAttribute('aria-pressed', String(replie));
  b.title = replie ? 'Afficher le graphique' : 'Réduire le graphique pour mieux lire la liste';
}

function construireGraphiqueJournal(): void {
  let replie = false;
  try { replie = localStorage.getItem('linky.journal.graphique') === 'replie'; } catch { /* stockage indisponible */ }
  appliquerGraphiqueJournal(replie);
  $('journal-graphique').addEventListener('click', () => {
    replie = !replie;
    try { localStorage.setItem('linky.journal.graphique', replie ? 'replie' : 'ouvert'); } catch { /* stockage indisponible */ }
    appliquerGraphiqueJournal(replie);
    if (!replie) requestAnimationFrame(dessinerTout);   // la frise se redessine à sa taille
  });
}

function construireRecap(): void {
  let masque = true;   // la vue circulaire se suffit : récapitulatif masqué par défaut
  try { masque = localStorage.getItem('linky.recap') !== 'visible'; } catch { /* stockage indisponible */ }
  appliquerRecap(masque);
  $('bouton-recap').addEventListener('click', () => {
    masque = !masque;
    try { localStorage.setItem('linky.recap', masque ? 'masque' : 'visible'); } catch { /* stockage indisponible */ }
    appliquerRecap(masque);
    requestAnimationFrame(dessinerTout);   // la place du graphique change
  });
}

// ---------- Affichage et tableaux ----------

function dessinerTout(): void {
  if (affichage === 'circulaire') {
    dessinerVueCirculaire();
    return;
  }
  if (affichage === 'journal') {
    dessinerJournal();
    return;
  }
  if (affichage === 'repartition') {
    dessinerRepartition();
    return;
  }
  dessinerPuissance();
  dessinerConso();
  dessinerTalon();
}

function appliquerAffichage(): void {
  const main = $('principal');
  main.classList.toggle('complet', affichage === 'complet');
  main.classList.toggle('circulaire', affichage === 'circulaire');
  main.classList.toggle('journal', affichage === 'journal');
  main.classList.toggle('repartition', affichage === 'repartition');
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="affichage"]')) r.checked = r.value === affichage;
  if (affichage === 'circulaire') void majEnergie().catch(signalerErreur);
  else if (affichage === 'journal') void majJournal().catch(signalerErreur);
  else if (affichage === 'repartition') void majRepartition().catch(signalerErreur);
  else void majPuissance().catch(signalerErreur);
  dessinerTout();
}

function construireReglages(): void {
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="affichage"]')) {
    r.addEventListener('change', () => {
      if (!r.checked) return;
      affichage = versAffichage(r.value);
      try { localStorage.setItem('linky.affichage', affichage); } catch { /* stockage indisponible */ }
      appliquerAffichage();
    });
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('.bascule[data-carte]')) {
    b.addEventListener('click', () => {
      const carte = $(b.dataset.carte ?? '');
      const tableau = !carte.classList.contains('vue-tableau');
      carte.classList.toggle('vue-tableau', tableau);
      b.setAttribute('aria-pressed', String(tableau));
      b.textContent = tableau ? 'Graphique' : 'Tableau';
      if (!tableau) dessinerTout();
    });
  }
}

// ---------- Boucles de mise à jour ----------

function signalerErreur(e: unknown): void {
  console.error(e);
  const c = $('capteur');
  c.textContent = '⚠ Serveur injoignable';
  c.classList.add('alerte');
}

function boucle(fonction: () => Promise<void>, ms: () => number): void {
  const tour = async () => {
    if (document.visibilityState === 'visible') await fonction().catch(signalerErreur);
    setTimeout(() => void tour(), ms());
  };
  void tour();
}

themeStore.initialize();
construireModeTablette();
construireSelecteurTheme();
construireOnglets();
construireReglages();
construireChoixConso();
construireJournal();
construireGraphiqueJournal();
construireRepartition();
construireRecap();
construireCentre();
construireAppareils();
construireLogement();
construirePeriode();
construireHorloge($('horloge'));
construireEtiquette(() => void majJournal().catch(signalerErreur));
appliquerAffichage();

boucle(async () => majDirect(await lire<Direct>('/api/direct')), () => 3000);
boucle(async () => { if (affichage === 'complet') await majPuissance(); }, () => (plage === '1h' ? 10_000 : 60_000));
boucle(majEnergie, () => 60_000);
boucle(majJournalDuJour, () => 60_000);
boucle(async () => { if (affichage === 'journal' && jourJournal === aujourdhuiLocal()) await majJournal(); }, () => 60_000);
boucle(async () => { if (affichage === 'repartition' && jourRepartition === aujourdhuiLocal()) await majRepartition(); }, () => 5 * 60_000);
boucle(majHistorique, () => 5 * 60_000);
boucle(majDiagnostic, () => 30_000);
boucle(majPlages, () => 10 * 60_000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  void lire<Direct>('/api/direct').then(majDirect).catch(signalerErreur);
  if (affichage === 'complet') void majPuissance().catch(signalerErreur);
  else if (affichage === 'journal') void majJournal().catch(signalerErreur);
  else if (affichage === 'repartition') void majRepartition().catch(signalerErreur);
  else void majEnergie().catch(signalerErreur);
});

let attenteRedim = 0;
new ResizeObserver(() => {
  clearTimeout(attenteRedim);
  attenteRedim = window.setTimeout(dessinerTout, 150);
}).observe(document.querySelector('main')!);
