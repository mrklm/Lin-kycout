// Serveur HTTP : API JSON (/api/...) et fichiers du tableau de bord (public/).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Apprentissage, Direct, Logement, Repartition, ReglagesLogement, PlagesHc, Energie, Etat, Jour, Journal, Plage, Profil, SeriePuissance } from '../commun/api.ts';
import { deduirePlages } from './plages.ts';
import { fusionnerLogement, lireLogement } from './logement.ts';
import { construireRepartition } from './repartition.ts';
import { etiqueter, evenementsApprentissage, lireFiche, lireSignature, reconnaitre } from './appareils.ts';
import { analyser, OPTIONS_DETECTION } from './evenements.ts';
import type { Base } from './base.ts';
import { abonnementJour, consoParJour, cout, energieParIntervalle, parMois, total } from './calculs.ts';
import type { Collecteur } from './collecteur.ts';
import type { Config } from './config.ts';
import { ajouterJours, debutJour, joursDansMois, partiesLocales } from './temps.ts';

const DOSSIER_PUBLIC = path.resolve(import.meta.dirname, '../../public');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
};

const H = 3_600_000, J = 24 * H;
const PLAGES: Record<Plage, { duree: number; pas: number }> = {
  '1h': { duree: H, pas: 0 },            // 0 = mesures brutes
  '6h': { duree: 6 * H, pas: 60_000 },
  '24h': { duree: J, pas: 5 * 60_000 },
  '7j': { duree: 7 * J, pas: 30 * 60_000 },
  '30j': { duree: 30 * J, pas: 2 * H },
};

export interface Contexte {
  config: Config;   // prix et seuils : ceux du profil du logement (voir appliquerLogement)
  base: Base;
  collecteur: Collecteur;
  version: string;
  demarrage: number;
  defautsLogement?: Logement;   // valeurs du .env, mémorisées au démarrage
  nomLogement?: string;
  heuresCreuses?: boolean;
  optarifApplique?: string | null;   // option tarifaire du compteur prise en compte dans le profil
}

const CLE_LOGEMENT = 'logement';

/** Profil du logement en vigueur : enregistré dans la base, sinon valeurs du .env. */
function logement(ctx: Contexte): ReglagesLogement {
  ctx.defautsLogement ??= { nom: '', heuresCreuses: true, prix: { ...ctx.config.prix }, seuils: { ...ctx.config.seuils } };
  // par défaut, l'option heures creuses suit ce qu'annonce le compteur (OPTARIF) ; un profil enregistré l'emporte
  const optarif = ctx.collecteur.etat.optarif;
  const defauts = optarif?.startsWith('BASE') ? { ...ctx.defautsLogement, heuresCreuses: false } : ctx.defautsLogement;
  const enregistre = ctx.base.reglage(CLE_LOGEMENT);
  const valeurs = fusionnerLogement(defauts, enregistre);
  return { valeurs, defauts, personnalise: valeurs !== defauts };
}

/** Recopie le profil dans la configuration : tous les calculs utilisent ces prix et seuils. */
function appliquerLogement(ctx: Contexte): ReglagesLogement {
  const r = logement(ctx);
  ctx.config.prix = { ...r.valeurs.prix };
  ctx.config.seuils = { ...r.valeurs.seuils };
  ctx.nomLogement = r.valeurs.nom;
  ctx.heuresCreuses = r.valeurs.heuresCreuses;
  ctx.optarifApplique = ctx.collecteur.etat.optarif;
  return r;
}

function envoyerJson(res: ServerResponse, code: number, donnees: unknown): void {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(donnees));
}

function entierBorne(v: string | null, defaut: number, min: number, max: number): number {
  const n = Number(v);
  return Number.isInteger(n) && v !== null ? Math.min(max, Math.max(min, n)) : defaut;
}

/** Jours calculés (conso + talon) entre `de` et `a` inclus. */
function jours(ctx: Contexte, de: string, a: string): Jour[] {
  const { config, base } = ctx;
  const maintenant = partiesLocales(Date.now(), config.fuseau);
  // un jour de plus pour connaître l'index de début du lendemain
  const lignes = base.lignesJours(de, ajouterJours(a, 1));
  const talons = base.talons(de, a);
  return consoParJour(lignes, config.prix, { jour: maintenant.jour, minutes: maintenant.heure * 60 + maintenant.minute })
    .filter(j => j.jour <= a)
    .map(j => ({ ...j, talon: talons.get(j.jour) ?? null }));
}

/**
 * Événements d'une journée, détectés dans les mesures brutes, attribués (signatures enregistrées)
 * puis reconnus automatiquement d'après les utilisations déjà attribuées (`references`).
 */
function journal(ctx: Contexte, jour: string, aujourdhui: string, references = ctx.base.toutesSignatures()): Journal {
  const debut = debutJour(jour, ctx.config.fuseau);
  const fin = debutJour(ajouterJours(jour, 1), ctx.config.fuseau);
  const marge = 6 * H;   // pour voir ce qui était déjà allumé avant minuit, et ce qui s'éteint après
  const points = ctx.base.mesuresEntre(debut - marge, fin + marge);
  const jourCalcule = jours(ctx, jour, jour)[0];
  return {
    jour, debut, fin,
    seuil: OPTIONS_DETECTION.seuil,
    nbMesures: points.filter(p => p.ts >= debut && p.ts < fin).length,
    consoJour: jourCalcule ? Math.round((jourCalcule.hp + jourCalcule.hc) * 1000) / 1000 : null,
    evenements: reconnaitre(
      etiqueter(analyser(points, debut, fin, jour === aujourdhui), ctx.base.signaturesEntre(debut - 60_000, fin + 60_000)),
      references),
  };
}

function direct(ctx: Contexte): Direct {
  // option tarifaire du compteur connue ou changée : le profil par défaut la suit
  if (ctx.collecteur.etat.optarif !== ctx.optarifApplique) appliquerLogement(ctx);
  const { config, collecteur } = ctx;
  const maintenant = Date.now();
  const { jour } = partiesLocales(maintenant, config.fuseau);
  const debutMois = `${jour.slice(0, 8)}01`;
  const hier = ajouterJours(jour, -1);
  const js = jours(ctx, debutMois < hier ? debutMois : hier, jour);

  const auj = js.find(j => j.jour === jour);
  const jHier = js.find(j => j.jour === hier);
  const duMois = js.filter(j => j.jour >= debutMois);
  const mois = total(duMois, config.prix);

  // Projection : coût moyen par jour mesuré complet (énergie + part d'abonnement), étendu au mois entier
  const complets = duMois.filter(j => !j.partiel && j.jour !== jour);
  const tc = total(complets, config.prix);
  const projection = complets.length >= 3
    ? Math.round((tc.cout + tc.abonnement) / complets.length * joursDansMois(jour.slice(0, 7)) * 100) / 100
    : null;

  // Hier, de minuit à la même heure qu'aujourd'hui (comparaison à durée égale)
  const debutAuj = debutJour(jour, config.fuseau);
  const debutHier = debutJour(hier, config.fuseau);
  const ecoule = maintenant - debutAuj;
  const ih = ctx.base.indexEntre(debutHier, debutHier + ecoule);
  let hierMemeHeure: Direct['hierMemeHeure'] = null;
  if (ih) {
    const hp = Math.round(ih.p1 - ih.p0) / 1000, hc = Math.round(ih.c1 - ih.c0) / 1000;
    hierMemeHeure = {
      hp, hc, cout: cout(hp, hc, config.prix),
      abonnement: Math.round(abonnementJour(config.prix) * (ecoule / J) * 10_000) / 10_000,
      partiel: ih.nb < (ecoule / 60_000) * 0.95,
    };
  }

  // Dernier talon de nuit : celui de cette nuit une fois 5 h passées, sinon celui de la veille
  const talons = ctx.base.talons(hier, jour);
  const jourTalon = partiesLocales(maintenant, config.fuseau).heure >= 5 && talons.has(jour) ? jour : hier;
  const vaTalon = talons.get(jourTalon);

  return {
    maintenant,
    logement: ctx.nomLogement ?? '',
    heuresCreuses: ctx.heuresCreuses ?? true,
    mesure: collecteur.derniere,
    capteur: collecteur.etat,
    isousc: collecteur.isousc,
    seuils: config.seuils,
    prix: config.prix,
    aujourdhui: auj
      ? { hp: auj.hp, hc: auj.hc, cout: auj.cout, abonnement: auj.abonnement, partiel: auj.partiel }
      : { hp: 0, hc: 0, cout: 0, abonnement: Math.round(abonnementJour(config.prix) * 10_000) / 10_000, partiel: true },
    hier: jHier ? { hp: jHier.hp, hc: jHier.hc, cout: jHier.cout, abonnement: jHier.abonnement, partiel: jHier.partiel } : null,
    mois: { ...mois, projection },
    hierMemeHeure,
    pic: ctx.base.pic(jour),
    talon: vaTalon === undefined ? null : { va: vaTalon, jour: jourTalon },
  };
}

function puissance(ctx: Contexte, plage: Plage): SeriePuissance {
  const { duree, pas } = PLAGES[plage];
  const a = Date.now(), de = a - duree;
  const points = pas === 0
    ? ctx.base.serieBrute(de)
    : ctx.base.serieAgregee(de - (de % pas), pas);
  return { plage, pas: pas || ctx.config.intervalleMs, de, a, points };
}

/** Horaires HC (recalculés au plus toutes les 10 minutes : la requête parcourt 14 jours de mesures). */
let cachePlages: { quand: number; valeur: PlagesHc } | null = null;
function plagesHc(ctx: Contexte): PlagesHc {
  const maintenant = Date.now();
  if (cachePlages && maintenant - cachePlages.quand < 10 * 60_000) return cachePlages.valeur;
  const de = maintenant - 14 * J;
  const premiere = ctx.base.premiereMesure(de);
  const jours = premiere === null ? 0 : Math.round(((maintenant - premiere) / J) * 10) / 10;
  const valeur = deduirePlages(ctx.base.bascules(de), ctx.config.fuseau, jours);
  cachePlages = { quand: maintenant, valeur };
  return valeur;
}

async function etat(ctx: Contexte): Promise<Etat> {
  let taille = 0;
  for (const suffixe of ['', '-wal']) {
    try { taille += (await stat(path.join(ctx.config.dossierDonnees, `linky.db${suffixe}`))).size; } catch { /* absent */ }
  }
  return {
    version: ctx.version,
    demarrage: ctx.demarrage,
    ...ctx.base.compter(),
    tailleOctets: taille,
    intervalleSecondes: ctx.config.intervalleMs / 1000,
    retentionJours: ctx.config.retentionJours,
  };
}

/** Corps JSON d'une requête (10 ko au plus). */
async function lireCorps(req: IncomingMessage): Promise<unknown> {
  // Exiger du JSON : un autre site ne peut pas envoyer ce type sans l'accord du serveur (CORS)
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new ErreurRequete(415, 'JSON attendu');
  let taille = 0;
  const morceaux: Buffer[] = [];
  for await (const m of req) {
    taille += (m as Buffer).length;
    if (taille > 10_000) throw new ErreurRequete(413, 'Requête trop volumineuse');
    morceaux.push(m as Buffer);
  }
  try { return JSON.parse(Buffer.concat(morceaux).toString('utf8')); } catch { throw new ErreurRequete(400, 'JSON invalide'); }
}

class ErreurRequete extends Error {
  readonly code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}

/** Routes des appareils (lecture et écriture). Renvoie false si l'adresse ne les concerne pas. */
async function apiAppareils(ctx: Contexte, req: IncomingMessage, url: URL, res: ServerResponse): Promise<boolean> {
  const { base } = ctx;
  const m = /^\/api\/(appareils|signatures)(?:\/(\d+))?(\/signatures)?$/.exec(url.pathname);
  if (url.pathname === '/api/apprentissage' && req.method === 'GET') {
    const maintenant = Date.now();
    const de = Number(url.searchParams.get('de'));
    const debut = Number.isInteger(de) && de > maintenant - 6 * H && de <= maintenant ? de : maintenant;
    const points = base.mesuresEntre(debut - 2 * 60_000, maintenant + 1);
    const suivi: Apprentissage = {
      de: debut, maintenant,
      papp: ctx.collecteur.derniere?.papp ?? null,
      evenements: evenementsApprentissage(points, debut, maintenant),
    };
    envoyerJson(res, 200, suivi);
    return true;
  }
  if (!m) return false;
  const [, ressource, idTexte, sousSignatures] = m;
  const id = idTexte === undefined ? null : Number(idTexte);
  const methode = req.method;

  if (ressource === 'signatures') {
    if (id === null || sousSignatures || methode !== 'DELETE') throw new ErreurRequete(405, 'Méthode non permise');
    if (!base.supprimerSignature(id)) throw new ErreurRequete(404, 'Signature introuvable');
    envoyerJson(res, 200, { ok: true });
    return true;
  }
  if (id === null) {
    if (methode === 'GET') { envoyerJson(res, 200, base.appareils()); return true; }
    if (methode !== 'POST') throw new ErreurRequete(405, 'Méthode non permise');
    const fiche = lireFiche(await lireCorps(req));
    if (typeof fiche === 'string') throw new ErreurRequete(400, fiche);
    const nouveau = base.creerAppareil(fiche);
    if (nouveau === null) throw new ErreurRequete(409, 'Un appareil porte déjà ce nom');
    envoyerJson(res, 201, base.appareil(nouveau));
    return true;
  }
  if (sousSignatures) {
    if (methode !== 'POST') throw new ErreurRequete(405, 'Méthode non permise');
    if (!base.appareil(id)) throw new ErreurRequete(404, 'Appareil introuvable');
    const signature = lireSignature(await lireCorps(req));
    if (typeof signature === 'string') throw new ErreurRequete(400, signature);
    base.ajouterSignature(id, signature);
    envoyerJson(res, 201, base.appareil(id));
    return true;
  }
  if (methode === 'GET') {
    const a = base.appareil(id);
    if (!a) throw new ErreurRequete(404, 'Appareil introuvable');
    envoyerJson(res, 200, a);
    return true;
  }
  if (methode === 'PUT') {
    const fiche = lireFiche(await lireCorps(req));
    if (typeof fiche === 'string') throw new ErreurRequete(400, fiche);
    const r = base.modifierAppareil(id, fiche);
    if (r === null) throw new ErreurRequete(409, 'Un appareil porte déjà ce nom');
    if (!r) throw new ErreurRequete(404, 'Appareil introuvable');
    envoyerJson(res, 200, base.appareil(id));
    return true;
  }
  if (methode === 'DELETE') {
    if (!base.supprimerAppareil(id)) throw new ErreurRequete(404, 'Appareil introuvable');
    envoyerJson(res, 200, { ok: true });
    return true;
  }
  throw new ErreurRequete(405, 'Méthode non permise');
}

/** GET : profil en vigueur ; PUT : l'enregistrer ; DELETE : revenir aux valeurs du .env. */
async function apiLogement(ctx: Contexte, req: IncomingMessage, url: URL, res: ServerResponse): Promise<boolean> {
  if (url.pathname !== '/api/logement') return false;
  if (req.method === 'PUT') {
    const l = lireLogement(await lireCorps(req));
    if (typeof l === 'string') throw new ErreurRequete(400, l);
    ctx.base.ecrireReglage(CLE_LOGEMENT, JSON.stringify(l));
  } else if (req.method === 'DELETE') {
    ctx.base.ecrireReglage(CLE_LOGEMENT, null);
  } else if (req.method !== 'GET' && req.method !== 'HEAD') {
    throw new ErreurRequete(405, 'Méthode non permise');
  }
  envoyerJson(res, 200, appliquerLogement(ctx));
  return true;
}

async function api(ctx: Contexte, req: IncomingMessage, url: URL, res: ServerResponse): Promise<void> {
  try {
    if (await apiLogement(ctx, req, url, res)) return;
    if (await apiAppareils(ctx, req, url, res)) return;
  } catch (e) {
    if (e instanceof ErreurRequete) return envoyerJson(res, e.code, { erreur: e.message });
    throw e;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return envoyerJson(res, 405, { erreur: 'Méthode non permise' });
  return apiLecture(ctx, url, res);
}

async function apiLecture(ctx: Contexte, url: URL, res: ServerResponse): Promise<void> {
  const aujourdhui = partiesLocales(Date.now(), ctx.config.fuseau).jour;
  switch (url.pathname) {
    case '/api/sante':
      return envoyerJson(res, 200, { ok: true });
    case '/api/direct':
      return envoyerJson(res, 200, direct(ctx));
    case '/api/puissance': {
      const plage = url.searchParams.get('plage') ?? '24h';
      if (!(plage in PLAGES)) return envoyerJson(res, 400, { erreur: 'Plage inconnue' });
      return envoyerJson(res, 200, puissance(ctx, plage as Plage));
    }
    case '/api/energie': {
      const pas = 15 * 60_000, a = Date.now();
      const de = a - 24 * H;
      const debut = de - (de % pas);
      const energie: Energie = {
        pas, de: debut, a,
        points: energieParIntervalle(ctx.base.lignesIntervalles(debut, pas), pas),
      };
      return envoyerJson(res, 200, energie);
    }
    case '/api/evenements': {
      const jour = url.searchParams.get('jour') ?? aujourdhui;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(jour) || Number.isNaN(Date.parse(jour))) {
        return envoyerJson(res, 400, { erreur: 'Date invalide (AAAA-MM-JJ attendu)' });
      }
      return envoyerJson(res, 200, journal(ctx, jour, aujourdhui));
    }
    case '/api/repartition': {
      // jours se terminant au jour demandé (inclus)
      const jour = url.searchParams.get('jour') ?? aujourdhui;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(jour) || Number.isNaN(Date.parse(jour))) {
        return envoyerJson(res, 400, { erreur: 'Date invalide (AAAA-MM-JJ attendu)' });
      }
      const n = entierBorne(url.searchParams.get('jours'), 1, 1, 31);
      const fin = jour > aujourdhui ? aujourdhui : jour;
      const references = ctx.base.toutesSignatures();
      const journaux = Array.from({ length: n }, (_, i) => journal(ctx, ajouterJours(fin, i - n + 1), aujourdhui, references));
      const r: Repartition = construireRepartition(journaux, ctx.base.appareils());
      return envoyerJson(res, 200, r);
    }
    case '/api/jours': {
      const n = entierBorne(url.searchParams.get('n'), 30, 1, 3660);
      return envoyerJson(res, 200, jours(ctx, ajouterJours(aujourdhui, 1 - n), aujourdhui));
    }
    case '/api/mois': {
      const n = entierBorne(url.searchParams.get('n'), 12, 1, 120);
      const d = new Date(`${aujourdhui.slice(0, 7)}-01T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - (n - 1));
      const js = jours(ctx, d.toISOString().slice(0, 10), aujourdhui);
      return envoyerJson(res, 200, parMois(js, ctx.config.prix));
    }
    case '/api/profil': {
      const n = entierBorne(url.searchParams.get('jours'), 30, 1, 365);
      const profil: Profil = { jours: n, heures: ctx.base.profilHoraire(ajouterJours(aujourdhui, 1 - n)) };
      return envoyerJson(res, 200, profil);
    }
    case '/api/plages':
      return envoyerJson(res, 200, plagesHc(ctx));
    case '/api/etat':
      return envoyerJson(res, 200, await etat(ctx));
    default:
      return envoyerJson(res, 404, { erreur: 'Adresse inconnue' });
  }
}

async function fichier(url: URL, res: ServerResponse): Promise<void> {
  const relatif = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const chemin = path.resolve(DOSSIER_PUBLIC, `.${relatif}`);
  if (!chemin.startsWith(DOSSIER_PUBLIC + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const contenu = await readFile(chemin);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(chemin)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(contenu);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Page introuvable');
  }
}

export function creerServeur(ctx: Contexte): Server {
  appliquerLogement(ctx);
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const estApi = url.pathname.startsWith('/api/');
    if (!estApi && req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    const traitement = estApi ? api(ctx, req, url, res) : fichier(url, res);
    traitement.catch(e => {
      console.error(`Erreur sur ${url.pathname} :`, e);
      if (!res.headersSent) envoyerJson(res, 500, { erreur: 'Erreur interne du serveur' });
      else res.end();
    });
  });
}
