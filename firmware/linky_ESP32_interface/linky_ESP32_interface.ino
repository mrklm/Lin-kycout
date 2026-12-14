/*
  Compteur TIC Linky - ESP32 + PC817C
  Version "interface" : page web complete, utilisable seule (sans serveur)

  - Onglet "General" : puissance en direct avec alerte de seuil et jauge par rapport a l'abonnement,
    graphique de la derniere heure (1 point / minute) et des dernieres 24 h (1 point / 15 min),
    conso et cout du jour, talon de nuit, historique des 7 derniers jours (conserve apres une coupure)
  - Onglet "Circulaire" : horloge des dernieres 24 h, une barre par quart d'heure (energie HP / HC)
  - Bouton parametres : nom du logement, option tarifaire, prix du kWh, abonnement, seuils
    (enregistres dans la memoire permanente de l'ESP32)
  - Option tarifaire detectee sur la TIC (OPTARIF) : heures creuses (index HCHC / HCHP)
    ou Base (index BASE, range dans hchp ; hchc vaut alors 0)
  - Diagnostic de la lecture TIC (repliable)

  Carte dans l'IDE Arduino : "ESP32 Dev Module"
  Lecture de la teleinformation (mode historique, 1200 bauds 7E1) sur GPIO16 (D16)
  Page web : http://linky.local  (ou l'adresse IP affichee dans le moniteur serie)
*/

#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <ArduinoOTA.h>
#include <Preferences.h>
#include <time.h>

// ================== A MODIFIER ==================
const char* WIFI_SSID = "TON_WIFI";
const char* WIFI_PASS = "TON_MOT_DE_PASSE";
// Valeurs par defaut des parametres : modifiables ensuite depuis la page web (bouton engrenage)
const float PRIX_HP_DEFAUT    = 0.2142;  // EUR/kWh TTC heures pleines (Tarif Bleu, aout 2026)
const float PRIX_HC_DEFAUT    = 0.1589;  // EUR/kWh TTC heures creuses
const float PRIX_BASE_DEFAUT  = 0.1952;  // EUR/kWh TTC option Base (a verifier sur la facture)
const float ABONNEMENT_DEFAUT = 19.88;   // EUR/mois TTC (0 = non compte)
const long  SEUIL_ATTENTION_DEFAUT = 4500;  // VA : affichage orange au-dessus
const long  SEUIL_ALERTE_DEFAUT    = 7000;  // VA : affichage rouge au-dessus
// ================================================

const char* VERSION_FIRMWARE = "0.20.0";
const int PIN_TIC = 16;              // sortie du PC817 (broche 4, collecteur) -> GPIO16 (D16)

WebServer server(80);
Preferences prefs;                   // memoire permanente (historique des jours, parametres)

// ---- Valeurs lues sur la TIC ----
long   papp   = -1;   // puissance apparente (VA)
long   iinst  = -1;   // courant instantane (A)
long   hchc   = -1;   // index heures creuses (Wh) ; 0 en option Base
long   hchp   = -1;   // index heures pleines (Wh) ; index BASE en option Base
long   isousc = -1;   // intensite souscrite (A)
String ptec   = "";   // periode tarifaire en cours (HP.. / HC.. ; TH.. en option Base)
String optarif = "";  // option tarifaire annoncee par le compteur (HC.. / BASE / ...)

unsigned long derniereLigne = 0;
unsigned long lignesOK = 0;
unsigned long erreursChecksum = 0;

// ---- Diagnostic ----
unsigned long octetsRecus = 0;
String brut = "";

// ---- Conso du jour ----
long hchcDebut = -1, hchpDebut = -1;
int  jourDebut = -1, moisDebut = -1;
bool depuisMinuit = false;

// ---- Historique des puissances ----
long sommePapp = 0;                  // somme des PAPP recues pendant la minute en cours
long nbPapp = 0;
unsigned long debutMinute = 0;

const int NB_MIN = 60;               // derniere heure, 1 point par minute
int  histoMin[NB_MIN];
int  idxMin = 0, nbMin = 0;

// Dernieres 24 h, 1 point par quart d'heure (cale sur l'horloge des que l'heure est connue)
const int NB_QUART = 96;
int      histoQuart[NB_QUART];       // puissance moyenne (VA), -1 = pas de mesure
uint32_t quartDebut[NB_QUART];       // debut du quart d'heure (heure Unix), 0 = heure inconnue
int16_t  quartHp[NB_QUART];          // energie heures pleines (Wh), -1 = inconnue
int16_t  quartHc[NB_QUART];          // energie heures creuses (Wh), -1 = inconnue
int  idxQuart = 0, nbQuart = 0;
long sommeQuart = 0;
int  nbDansQuart = 0;
long cleQuart = -1;                  // numero du quart d'heure en cours
uint32_t debutQuart = 0;
long hchcQuart = -1, hchpQuart = -1; // index au debut du quart d'heure en cours

// ---- Talon de nuit ----
long talonEnCours = -1;              // mini de la nuit en cours (entre 1 h et 5 h)
long talonNuit = -1;                 // mini de la derniere nuit complete

// ---- Historique des jours (memoire permanente) ----
struct Jour {
  char  date[6];                     // "JJ/MM"
  float hp;                          // kWh heures pleines (tout, en option Base)
  float hc;                          // kWh heures creuses
  bool  partiel;                     // true si la journee n'a pas ete mesuree en entier
};
const int NB_JOURS = 7;
Jour jours[NB_JOURS];
int  nbJours = 0;

// ---- Parametres du logement (memoire permanente) ----
struct Reglages {
  uint8_t format;                    // version de la structure
  uint8_t option;                    // 0 = automatique (OPTARIF), 1 = heures creuses, 2 = base
  char    nom[121];                  // nom du logement (UTF-8), vide = aucun
  float   prixHp, prixHc, prixBase;  // EUR/kWh TTC
  float   abonnement;                // EUR/mois TTC
  long    seuilAttention, seuilAlerte;  // VA
};
const uint8_t FORMAT_REGLAGES = 1;
Reglages reglages;

// ---- Lecture des lignes TIC ----
String ligne;
bool dansLigne = false;

// ==================================================================
//  Lecture et decodage de la TIC
// ==================================================================

bool checksumOK(const String& l) {
  int n = l.length();
  if (n < 4) return false;
  if (l.charAt(n - 2) != ' ') return false;
  unsigned int somme = 0;
  for (int i = 0; i < n - 2; i++) somme += (unsigned char)l.charAt(i);
  char attendu = (char)((somme & 0x3F) + 0x20);
  return l.charAt(n - 1) == attendu;
}

void traiterLigne(const String& l) {
  if (!checksumOK(l)) { erreursChecksum++; return; }
  String data = l.substring(0, l.length() - 2);
  int sp = data.indexOf(' ');
  if (sp < 0) return;
  String etiquette = data.substring(0, sp);
  String valeur    = data.substring(sp + 1);

  lignesOK++;
  derniereLigne = millis();

  if (etiquette == "PAPP") {
    papp = valeur.toInt();
    sommePapp += papp;
    nbPapp++;
  }
  else if (etiquette == "IINST")   iinst  = valeur.toInt();
  else if (etiquette == "HCHC")    hchc   = valeur.toInt();
  else if (etiquette == "HCHP")    hchp   = valeur.toInt();
  else if (etiquette == "BASE")  { hchp   = valeur.toInt(); hchc = 0; }   // option Base : un seul index
  else if (etiquette == "ISOUSC")  isousc = valeur.toInt();
  else if (etiquette == "PTEC")    ptec   = valeur;
  else if (etiquette == "OPTARIF") optarif = valeur;
}

void lireTIC() {
  while (Serial2.available()) {
    char c = Serial2.read() & 0x7F;

    octetsRecus++;
    if (brut.length() > 60) brut.remove(0, 1);
    brut += (c >= 32 && c < 127) ? c : '.';

    if (c == 0x0A) {
      ligne = "";
      dansLigne = true;
    } else if (c == 0x0D) {
      if (dansLigne) traiterLigne(ligne);
      dansLigne = false;
    } else if (c == 0x02 || c == 0x03 || c == 0x04) {
      dansLigne = false;
    } else if (dansLigne) {
      if (ligne.length() < 40) ligne += c;
      else dansLigne = false;
    }
  }
}

// ==================================================================
//  Parametres du logement (memoire permanente)
// ==================================================================

void reglagesParDefaut() {
  memset(&reglages, 0, sizeof(reglages));
  reglages.format = FORMAT_REGLAGES;
  reglages.option = 0;
  reglages.prixHp = PRIX_HP_DEFAUT;
  reglages.prixHc = PRIX_HC_DEFAUT;
  reglages.prixBase = PRIX_BASE_DEFAUT;
  reglages.abonnement = ABONNEMENT_DEFAUT;
  reglages.seuilAttention = SEUIL_ATTENTION_DEFAUT;
  reglages.seuilAlerte = SEUIL_ALERTE_DEFAUT;
}

void chargerReglages() {
  reglagesParDefaut();
  prefs.begin("linky", true);
  if (prefs.isKey("reglages") && prefs.getBytesLength("reglages") == sizeof(Reglages)) {
    Reglages r;
    prefs.getBytes("reglages", &r, sizeof(Reglages));
    if (r.format == FORMAT_REGLAGES) {
      r.nom[sizeof(r.nom) - 1] = 0;
      reglages = r;
    }
  }
  prefs.end();
}

void sauverReglages() {
  prefs.begin("linky", false);
  prefs.putBytes("reglages", &reglages, sizeof(Reglages));
  prefs.end();
}

/** Option heures creuses en vigueur : choisie dans les parametres, sinon annoncee par le compteur. */
bool heuresCreuses() {
  if (reglages.option == 1) return true;
  if (reglages.option == 2) return false;
  return !optarif.startsWith("BASE");
}

float prixHp() { return heuresCreuses() ? reglages.prixHp : reglages.prixBase; }
float prixHc() { return heuresCreuses() ? reglages.prixHc : reglages.prixBase; }

// ==================================================================
//  Historique des jours (memoire permanente)
// ==================================================================

void chargerJours() {
  prefs.begin("linky", true);
  nbJours = prefs.getInt("nbJours", 0);
  if (nbJours < 0 || nbJours > NB_JOURS) nbJours = 0;
  if (nbJours > 0) prefs.getBytes("jours", jours, sizeof(Jour) * nbJours);
  prefs.end();
}

void sauverJours() {
  prefs.begin("linky", false);
  prefs.putInt("nbJours", nbJours);
  prefs.putBytes("jours", jours, sizeof(Jour) * nbJours);
  prefs.end();
}

void ajouterJour(const Jour& j) {
  if (nbJours == NB_JOURS) {                     // plein : on decale, le plus ancien sort
    for (int i = 1; i < NB_JOURS; i++) jours[i - 1] = jours[i];
    nbJours--;
  }
  jours[nbJours++] = j;
  sauverJours();
}

// ==================================================================
//  Conso du jour + passage a minuit
// ==================================================================

bool heureLocale(struct tm& t) {
  return getLocalTime(&t, 10);
}

/** Heure Unix (s), 0 tant que l'heure n'a pas ete recue par NTP. */
uint32_t heureUnix() {
  time_t maintenant = time(nullptr);
  return maintenant > 1700000000 ? (uint32_t)maintenant : 0;
}

void majJour() {
  static unsigned long dernierPassage = 0;
  if (millis() - dernierPassage < 5000) return;
  dernierPassage = millis();

  if (hchc < 0 || hchp < 0) return;

  struct tm t;
  if (heureLocale(t)) {
    if (t.tm_mday != jourDebut) {
      if (jourDebut != -1) {                     // une journee vient de se terminer
        Jour j;
        snprintf(j.date, sizeof(j.date), "%02d/%02d", jourDebut, moisDebut);
        j.hp = (hchp - hchpDebut) / 1000.0;
        j.hc = (hchc - hchcDebut) / 1000.0;
        j.partiel = !depuisMinuit;
        ajouterJour(j);
        depuisMinuit = true;
      }
      jourDebut = t.tm_mday;
      moisDebut = t.tm_mon + 1;
      hchcDebut = hchc;
      hchpDebut = hchp;
    }
  } else if (hchcDebut < 0) {
    hchcDebut = hchc;
    hchpDebut = hchp;
  }
}

// ==================================================================
//  Historique des puissances (minute / quart d'heure) + talon de nuit
// ==================================================================

/** Energie consommee depuis l'index `debut` (Wh), -1 si inconnue. */
int16_t energieDepuis(long debut, long index) {
  if (debut < 0 || index < debut) return -1;
  long e = index - debut;
  return (int16_t)(e > 32000 ? 32000 : e);
}

void demarrerQuart(long cle, uint32_t unix) {
  cleQuart = cle;
  debutQuart = unix ? (uint32_t)(cle * 900L) : 0;
  hchcQuart = hchc;
  hchpQuart = hchp;
  sommeQuart = 0;
  nbDansQuart = 0;
}

void fermerQuart() {
  histoQuart[idxQuart] = (nbDansQuart > 0) ? (int)(sommeQuart / nbDansQuart) : -1;
  quartDebut[idxQuart] = debutQuart;
  quartHp[idxQuart] = energieDepuis(hchpQuart, hchp);
  quartHc[idxQuart] = energieDepuis(hchcQuart, hchc);
  idxQuart = (idxQuart + 1) % NB_QUART;
  if (nbQuart < NB_QUART) nbQuart++;
}

void majHistorique() {
  if (millis() - debutMinute < 60000) return;
  debutMinute = millis();

  int moyenne = (nbPapp > 0) ? (int)(sommePapp / nbPapp) : -1;
  sommePapp = 0;
  nbPapp = 0;

  // Derniere heure
  histoMin[idxMin] = moyenne;
  idxMin = (idxMin + 1) % NB_MIN;
  if (nbMin < NB_MIN) nbMin++;

  // Dernieres 24 h : quarts d'heure cales sur l'horloge (00, 15, 30, 45), sinon toutes les 15 min
  if (moyenne >= 0) { sommeQuart += moyenne; nbDansQuart++; }
  uint32_t unix = heureUnix();
  long cle = unix ? (long)(unix / 900) : 1000000000L + (long)(millis() / 900000UL);
  if (cleQuart < 0) demarrerQuart(cle, unix);
  else if (cle != cleQuart) { fermerQuart(); demarrerQuart(cle, unix); }

  // Talon de nuit : minimum des moyennes minute entre 1 h et 5 h
  struct tm t;
  if (heureLocale(t)) {
    if (t.tm_hour >= 1 && t.tm_hour < 5) {
      if (moyenne >= 0 && (talonEnCours < 0 || moyenne < talonEnCours)) talonEnCours = moyenne;
    } else if (t.tm_hour >= 5 && talonEnCours >= 0) {
      talonNuit = talonEnCours;                  // la nuit est terminee
      talonEnCours = -1;
    }
  }
}

// ==================================================================
//  Page web
// ==================================================================

String jsonTexte(const String& s) {
  String r = "";
  for (unsigned int i = 0; i < s.length(); i++) {
    char c = s.charAt(i);
    if (c == '"' || c == '\\') r += '\\';
    if ((unsigned char)c >= 32) r += c;
  }
  return r;
}

const char PAGE[] PROGMEM = R"rawliteral(
<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Compteur Linky</title>
<style>
:root{--fond:#f4f4f2;--carte:#fff;--texte:#222;--doux:#777;--trait:#e2e2dd;--hp:#a32d2d;--hc:#0f6e56;--accent:#185fa5;--orange:#ba7517;--rouge:#c0392b}
@media (prefers-color-scheme:dark){:root{--fond:#161616;--carte:#232323;--texte:#eee;--doux:#999;--trait:#3a3a3a;--hp:#f09595;--hc:#5dcaa5;--accent:#85b7eb;--orange:#ef9f27;--rouge:#f07060}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{font-family:-apple-system,system-ui,sans-serif;margin:0;padding:14px;background:var(--fond);color:var(--texte);max-width:720px;margin:auto}
.entete{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:4px 0 10px}
h1{font-size:19px;margin:0;white-space:nowrap}
h1 .nom{font-weight:400;color:var(--doux)}
h1 .nom:not(:empty)::before{content:' · '}
@media (max-width:480px){h1 .nom{display:block;font-size:15px}h1 .nom:not(:empty)::before{content:none}}
.droite{display:flex;gap:8px;align-items:center}
.pastille{font-size:13px;padding:4px 10px;border-radius:20px;color:#fff;font-weight:600;white-space:nowrap}
.rond{width:34px;height:34px;border-radius:50%;border:1px solid var(--trait);background:var(--carte);color:var(--texte);font-size:18px;line-height:1;cursor:pointer;padding:0}
.carte{background:var(--carte);border-radius:14px;padding:14px;margin-bottom:12px}
.titre{font-size:12px;color:var(--doux);text-transform:uppercase;letter-spacing:.04em;margin-bottom:6px}
.grand{font-size:60px;font-weight:700;line-height:1}
.unite{font-size:20px;color:var(--doux);font-weight:400}
.ligne{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--trait)}
.ligne:last-child{border-bottom:none}
.jauge{height:8px;background:var(--trait);border-radius:4px;margin-top:12px;overflow:hidden}
.jauge div{height:100%;border-radius:4px;transition:width .5s}
.petit{font-size:12px;color:var(--doux)}
.onglets{display:flex;gap:6px}
.onglets button{border:1px solid var(--trait);background:none;color:var(--texte);border-radius:8px;padding:3px 10px;font-size:13px;cursor:pointer}
.onglets button.actif{background:var(--accent);border-color:var(--accent);color:#fff}
.vues{margin-bottom:12px}
.vues button{padding:6px 14px;font-size:14px}
canvas{width:100%;height:180px;display:block;margin-top:8px}
#circ{height:auto;aspect-ratio:1/1;max-width:560px;margin:8px auto 0}
.deux{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.chiffre{font-size:26px;font-weight:700}
.barre{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--trait);margin-top:3px}
.jour{padding:6px 0;border-bottom:1px solid var(--trait)}
.jour:last-child{border-bottom:none}
.hp{color:var(--hp)}.hc{color:var(--hc)}
.legende{display:flex;gap:14px;justify-content:center;font-size:12px;color:var(--doux);margin-top:6px}
.legende i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}
details summary{cursor:pointer;color:var(--doux);font-size:13px}
.brut{font-family:monospace;font-size:12px;word-break:break-all;background:var(--fond);padding:6px;border-radius:6px;margin-top:6px}
dialog{border:none;border-radius:14px;background:var(--carte);color:var(--texte);padding:16px;width:min(400px,calc(100vw - 24px))}
dialog::backdrop{background:rgba(0,0,0,.45)}
form.reglages{display:grid;gap:10px}
form.reglages label{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:14px}
form.reglages input,form.reglages select{font:inherit;font-size:14px;padding:5px 7px;border-radius:7px;border:1px solid var(--trait);background:var(--fond);color:var(--texte);width:9.5em;min-width:0}
form.reglages #r-nom{width:13em}
form.reglages select{width:15em}
.boutons{display:flex;gap:8px;justify-content:flex-end}
.bouton{font:inherit;font-size:14px;padding:6px 12px;border-radius:8px;border:1px solid var(--trait);background:none;color:var(--texte);cursor:pointer}
.bouton.principal{background:var(--accent);border-color:var(--accent);color:#fff}
</style></head><body>

<div class="entete">
  <h1>Compteur Linky<span class="nom" id="nom"></span></h1>
  <div class="droite"><span class="pastille" id="periode">-</span><button class="rond" id="b-reglages" title="Paramètres" aria-label="Paramètres">&#9881;</button></div>
</div>
<div class="onglets vues"><button id="o-general" class="actif" onclick="vue('general')">Général</button><button id="o-circ" onclick="vue('circ')">Circulaire</button></div>

<div id="v-general">
<div class="carte">
  <div class="titre">Puissance instantanée</div>
  <div><span class="grand" id="papp">-</span> <span class="unite">VA</span></div>
  <div class="petit" id="courant">-</div>
  <div class="jauge"><div id="jauge"></div></div>
  <div class="petit" id="pourcent" style="margin-top:4px">-</div>
</div>

<div class="carte">
  <div style="display:flex;justify-content:space-between;align-items:center">
    <div class="titre" style="margin:0">Puissance (kVA)</div>
    <div class="onglets"><button id="b1h" class="actif" onclick="choix('1h')">1 h</button><button id="b24h" onclick="choix('24h')">24 h</button></div>
  </div>
  <canvas id="graphe"></canvas>
</div>

<div class="carte">
  <div class="titre" id="depuis">Aujourd'hui</div>
  <div class="deux">
    <div><div class="petit hp" id="lbl-hp">Heures pleines</div><div class="chiffre" id="jhp">-</div></div>
    <div id="col-hc"><div class="petit hc">Heures creuses</div><div class="chiffre" id="jhc">-</div></div>
  </div>
  <div class="ligne" style="margin-top:8px"><b>Coût estimé</b><b id="cout">-</b></div>
  <div class="petit" id="cout-detail"></div>
</div>

<div class="carte">
  <div class="titre">Talon de nuit (1 h - 5 h)</div>
  <div class="ligne"><span>Dernière nuit</span><b id="talon">-</b></div>
  <div class="ligne"><span>Nuit en cours</span><span id="talon2">-</span></div>
  <div class="petit" style="margin-top:6px">Ce qui consomme en permanence : box, réfrigérateur, veilles…</div>
</div>

<div class="carte">
  <div class="titre">7 derniers jours</div>
  <div id="jours"><div class="petit">Pas encore de journée complète enregistrée.</div></div>
</div>

<div class="carte">
  <div class="titre">Index compteur</div>
  <div class="ligne"><span class="hp" id="lbl-ihp">Heures pleines</span><span id="ihp">-</span></div>
  <div class="ligne" id="l-ihc"><span class="hc">Heures creuses</span><span id="ihc">-</span></div>
</div>

<div class="carte">
  <details><summary>Diagnostic</summary>
  <div class="ligne"><span>Option tarifaire (compteur)</span><span id="optarif">-</span></div>
  <div class="ligne"><span>Caractères reçus</span><span id="octets">-</span></div>
  <div class="ligne"><span>Lignes valides</span><span id="lok">-</span></div>
  <div class="ligne"><span>Erreurs</span><span id="err">-</span></div>
  <div class="ligne"><span>Dernière ligne valide</span><span id="age">-</span></div>
  <div class="ligne"><span>Version du firmware</span><span id="version">-</span></div>
  <div class="brut" id="brut">-</div>
  </details>
</div>
</div>

<div id="v-circ" hidden>
<div class="carte">
  <div class="titre">Dernières 24 heures</div>
  <canvas id="circ"></canvas>
  <div class="legende" id="legende-circ"><span><i style="background:var(--hp)"></i>Heures pleines</span><span><i style="background:var(--hc)"></i>Heures creuses</span></div>
  <div class="petit" style="text-align:center;margin-top:6px">Une barre par quart d'heure, de longueur proportionnelle à l'énergie consommée. L'aiguille marque l'heure actuelle : juste avant elle, le plus récent ; juste après, il y a 24 h. L'historique repart de zéro après une coupure de courant.</div>
</div>
</div>

<dialog id="dlg">
<form class="reglages" id="f-reglages">
  <div class="titre" style="margin:0">Paramètres du logement</div>
  <label>Nom du logement <input id="r-nom" name="nom" maxlength="40" placeholder="facultatif" autocomplete="off"></label>
  <label>Option tarifaire <select id="r-option" name="option"><option value="0" id="r-auto">Selon le compteur</option><option value="1">Heures creuses</option><option value="2">Base</option></select></label>
  <label class="hcseul">Heures pleines (€/kWh) <input id="r-hp" name="prix_hp" inputmode="decimal" required></label>
  <label class="hcseul">Heures creuses (€/kWh) <input id="r-hc" name="prix_hc" inputmode="decimal" required></label>
  <label class="baseseul">Prix du kWh (€/kWh) <input id="r-base" name="prix_base" inputmode="decimal" required></label>
  <label>Abonnement (€/mois, 0 = non compté) <input id="r-abo" name="abonnement" inputmode="decimal" required></label>
  <label>Seuil d'attention (VA) <input id="r-att" name="seuil_attention" inputmode="numeric" required></label>
  <label>Seuil d'alerte (VA) <input id="r-ale" name="seuil_alerte" inputmode="numeric" required></label>
  <div class="petit">Prix TTC, tels qu'indiqués sur votre facture. Les paramètres sont enregistrés dans l'ESP32 et conservés après une coupure de courant.</div>
  <div class="petit" id="r-message" role="status"></div>
  <div class="boutons"><button type="button" class="bouton" id="r-fermer">Fermer</button><button type="submit" class="bouton principal">Enregistrer</button></div>
</form>
</dialog>

<script>
var D=null,H=null,R=null,mode='1h',vueActive='general';
function $(i){return document.getElementById(i)}
function css(v){return getComputedStyle(document.documentElement).getPropertyValue(v).trim()}
function nb(x,d){return x.toLocaleString('fr-FR',{minimumFractionDigits:d,maximumFractionDigits:d})}
function kwh(x){return nb(x,2)+' kWh'}
function eur(x){return nb(x,2)+' €'}
function aboJour(d){return d.abonnement>0?d.abonnement*12/365:0}
function fr(x){return String(x).replace('.',',')}
function nomOption(o){return !o?'pas encore lue':o.indexOf('BASE')==0?'Base':o.indexOf('HC')==0?'Heures creuses':o}

function maj(){fetch('/json').then(r=>r.json()).then(d=>{D=d;
  var hc=d.heures_creuses,enHC=hc&&d.ptec.indexOf('HC')==0;
  $('periode').textContent=!d.ptec?'-':!hc?'Toutes heures':enHC?'Heures creuses':'Heures pleines';
  $('periode').style.background=!d.ptec?'#999':!hc?css('--accent'):enHC?css('--hc'):css('--hp');
  $('nom').textContent=d.nom||'';
  document.title=d.nom?'Compteur Linky · '+d.nom:'Compteur Linky';
  var couleur=d.papp>=d.seuil_alerte?css('--rouge'):(d.papp>=d.seuil_attention?css('--orange'):css('--accent'));
  $('papp').textContent=d.papp<0?'-':d.papp.toLocaleString('fr-FR');
  $('papp').style.color=d.papp<0?'':couleur;
  $('courant').textContent=d.iinst<0?'-':d.iinst+' A sur '+d.isousc+' A souscrits';
  var max=d.isousc>0?d.isousc*200:9000,p=d.papp<0?0:Math.min(100,d.papp/max*100);
  $('jauge').style.width=p+'%';$('jauge').style.background=couleur;
  $('pourcent').textContent=d.papp<0?'':Math.round(p)+' % de l\'abonnement ('+(max/1000)+' kVA)';
  $('lbl-hp').textContent=hc?'Heures pleines':'Consommation';$('lbl-hp').classList.toggle('hp',hc);
  $('col-hc').hidden=!hc;
  $('jhp').textContent=kwh(d.jour_hp);$('jhc').textContent=kwh(d.jour_hc);
  var abo=aboJour(d);
  $('cout').textContent=eur(d.jour_hp*d.prix_hp+d.jour_hc*d.prix_hc+abo);
  $('cout-detail').textContent=abo>0?'dont abonnement : '+eur(abo)+' par jour':'abonnement non compté';
  $('depuis').textContent=d.depuis_minuit?"Aujourd'hui (depuis minuit)":"Depuis le démarrage";
  $('talon').textContent=d.talon_nuit<0?'pas encore mesuré':d.talon_nuit+' VA';
  $('talon2').textContent=d.talon_en_cours<0?'-':d.talon_en_cours+' VA';
  $('lbl-ihp').textContent=hc?'Heures pleines':'Index';$('lbl-ihp').classList.toggle('hp',hc);
  $('l-ihc').hidden=!hc;
  $('ihp').textContent=d.hchp<0?'-':nb(d.hchp/1000,1)+' kWh';
  $('ihc').textContent=d.hchc<0?'-':nb(d.hchc/1000,1)+' kWh';
  $('optarif').textContent=nomOption(d.optarif);
  $('octets').textContent=d.octets;$('lok').textContent=d.lignes_ok;$('err').textContent=d.erreurs;
  $('age').textContent=d.age_s>=9999?'jamais':'il y a '+d.age_s+' s';
  $('version').textContent=d.version||'-';
  $('brut').textContent=d.brut||'(rien)';
  $('legende-circ').hidden=!hc;
  jours(d);
  if(vueActive=='circ')dessineCirc();
}).catch(()=>{$('age').textContent='connexion perdue'});}

function jours(d){
  if(!d.jours.length)return;
  var max=0,hc=d.heures_creuses,abo=aboJour(d);d.jours.forEach(j=>{max=Math.max(max,j.hp+j.hc)});
  var h='';
  d.jours.slice().reverse().forEach(j=>{
    var t=j.hp+j.hc,c=j.hp*d.prix_hp+j.hc*d.prix_hc+abo;
    h+='<div class="jour"><div class="ligne" style="border:none;padding:0"><span>'+j.d+(j.p?' <span class="petit">(partiel)</span>':'')+'</span><span><b>'+kwh(t)+'</b> &middot; '+eur(c)+'</span></div>'
     +'<div class="barre" style="width:'+(max>0?t/max*100:0)+'%"><div style="width:'+(t>0?j.hp/t*100:0)+'%;background:'+(hc?'var(--hp)':'var(--accent)')+'"></div><div style="flex:1;background:var(--hc)"></div></div></div>';
  });
  $('jours').innerHTML=h;
}

function histo(){fetch('/histo').then(r=>r.json()).then(h=>{H=h;dessine()})}

function choix(m){mode=m;$('b1h').className=m=='1h'?'actif':'';$('b24h').className=m=='24h'?'actif':'';dessine()}

function vue(v){vueActive=v;
  $('v-general').hidden=v!='general';$('v-circ').hidden=v!='circ';
  $('o-general').className=v=='general'?'actif':'';$('o-circ').className=v=='circ'?'actif':'';
  try{localStorage.setItem('linky.vue',v)}catch(e){}
  dessine();
}

function dessine(){
  if(!H)return;
  if(vueActive=='circ'){dessineCirc();return}
  var v=mode=='1h'?H.min:H.quart, c=$('graphe'), r=window.devicePixelRatio||1;
  var W=c.clientWidth,Ht=c.clientHeight;if(!W)return;c.width=W*r;c.height=Ht*r;
  var x=c.getContext('2d');x.scale(r,r);x.clearRect(0,0,W,Ht);
  var g=38,dr=8,hh=14,bas=Ht-18,larg=W-g-dr;
  var vals=v.filter(a=>a>=0),mx=Math.max(1000,...vals)*1.15;
  var seuil=D?D.seuil_alerte:0;
  x.font='11px sans-serif';x.fillStyle=css('--doux');x.strokeStyle=css('--trait');x.lineWidth=1;
  for(var i=0;i<=4;i++){var yy=bas-(bas-hh)*i/4;x.beginPath();x.moveTo(g,yy);x.lineTo(W-dr,yy);x.stroke();
    x.textAlign='right';x.fillText((mx*i/4/1000).toFixed(1),g-6,yy+4);}
  if(seuil&&seuil<mx){var ys=bas-(bas-hh)*seuil/mx;x.setLineDash([4,4]);x.strokeStyle=css('--rouge');
    x.beginPath();x.moveTo(g,ys);x.lineTo(W-dr,ys);x.stroke();x.setLineDash([]);
    x.fillStyle=css('--rouge');x.textAlign='right';x.fillText('seuil',W-dr,ys-4);}
  var n=mode=='1h'?60:96;
  x.fillStyle=css('--doux');x.textAlign='left';x.fillText(mode=='1h'?'-60 min':'-24 h',g,Ht-3);
  x.textAlign='center';x.fillText(mode=='1h'?'-30 min':'-12 h',g+larg/2,Ht-3);
  x.textAlign='right';x.fillText('maintenant',W-dr,Ht-3);
  if(!vals.length){x.textAlign='center';x.fillText('Données en cours de collecte…',g+larg/2,(bas+hh)/2);return;}
  var debut=n-v.length;
  function px(i){return g+larg*(debut+i)/(n-1)}
  function py(a){return bas-(bas-hh)*a/mx}
  x.strokeStyle=css('--accent');x.lineWidth=2;x.lineJoin='round';x.beginPath();var on=false;
  v.forEach((a,i)=>{if(a<0){on=false;return}if(!on){x.moveTo(px(i),py(a));on=true}else x.lineTo(px(i),py(a))});
  x.stroke();
  x.globalAlpha=.12;x.fillStyle=css('--accent');x.beginPath();on=false;var dern=0;
  v.forEach((a,i)=>{if(a<0)return;if(!on){x.moveTo(px(i),bas);x.lineTo(px(i),py(a));on=true}else x.lineTo(px(i),py(a));dern=i});
  x.lineTo(px(dern),bas);x.closePath();x.fill();x.globalAlpha=1;
}

// Vue circulaire : 0 h en haut, sens des aiguilles d'une montre, une barre par quart d'heure
function secteur(x,cx,cy,ri,re,a1,a2,coul){if(re<=ri+.2)return;x.beginPath();x.arc(cx,cy,re,a1,a2);x.arc(cx,cy,ri,a2,a1,true);x.closePath();x.fillStyle=coul;x.fill()}
function angle(t){var d=new Date(t*1000);return (d.getHours()*60+d.getMinutes()+d.getSeconds()/60)/1440*2*Math.PI-Math.PI/2}
function dessineCirc(){
  var c=$('circ');if(!H||!c.clientWidth)return;
  var r=window.devicePixelRatio||1,W=c.clientWidth,Ht=c.clientHeight||W;c.width=W*r;c.height=Ht*r;
  var x=c.getContext('2d');x.setTransform(r,0,0,r,0,0);x.clearRect(0,0,W,Ht);
  var cx=W/2,cy=Ht/2,R=Math.min(W,Ht)/2-24,r0=R*.40,rb=R*.47,hc=!D||D.heures_creuses;
  var cHp=css(hc?'--hp':'--accent'),cHc=css('--hc');
  var q=(H.q||[]).slice();if(H.en_cours&&H.en_cours[0])q.push(H.en_cours);
  q=q.filter(e=>e[0]>0);
  function wh(e){return e[2]<0&&e[3]<0?(e[1]>0?e[1]/4:0):Math.max(0,e[2])+Math.max(0,e[3])}
  var emax=Math.max(50,...q.map(wh));
  x.strokeStyle=css('--trait');x.lineWidth=1;
  [.5,1].forEach(f=>{x.beginPath();x.arc(cx,cy,rb+(R-rb)*f,0,2*Math.PI);x.stroke()});
  x.fillStyle=css('--doux');x.font='12px sans-serif';x.textAlign='center';x.textBaseline='middle';
  for(var h=0;h<24;h+=3){var a=h/24*2*Math.PI-Math.PI/2;x.fillText(h+' h',cx+Math.cos(a)*(R+14),cy+Math.sin(a)*(R+14))}
  x.textAlign='left';x.font='11px sans-serif';x.fillText(Math.round(emax)+' Wh',cx+5,cy-R+8);
  var pas=2*Math.PI/96;
  q.forEach(e=>{var a=angle(e[0]),ehp,ehc;
    if(e[2]<0&&e[3]<0){ehp=wh(e);ehc=0}else{ehp=Math.max(0,e[2]);ehc=Math.max(0,e[3])}
    var r1=rb+(R-rb)*ehc/emax,r2=r1+(R-rb)*ehp/emax;
    secteur(x,cx,cy,rb,r1,a+pas*.08,a+pas*.92,cHc);
    secteur(x,cx,cy,r1,r2,a+pas*.08,a+pas*.92,cHp);
    if(hc)secteur(x,cx,cy,r0,rb-R*.03,a,a+pas*1.01,ehc>ehp?cHc:cHp);
  });
  var an=angle(Date.now()/1000);
  x.strokeStyle=css('--texte');x.lineWidth=1.5;x.beginPath();
  x.moveTo(cx+Math.cos(an)*r0,cy+Math.sin(an)*r0);x.lineTo(cx+Math.cos(an)*(R+4),cy+Math.sin(an)*(R+4));x.stroke();
  x.textAlign='center';x.textBaseline='middle';
  x.fillStyle=css('--texte');x.font='700 '+Math.round(r0*.42)+'px sans-serif';
  x.fillText(D&&D.papp>=0?D.papp.toLocaleString('fr-FR'):'-',cx,cy-r0*.22);
  x.fillStyle=css('--doux');x.font=Math.round(Math.max(11,r0*.13))+'px sans-serif';
  x.fillText('VA en ce moment',cx,cy+r0*.13);
  if(D){x.fillStyle=css('--texte');x.font='600 '+Math.round(Math.max(11,r0*.15))+'px sans-serif';
    x.fillText(kwh(D.jour_hp+D.jour_hc)+' · '+eur(D.jour_hp*D.prix_hp+D.jour_hc*D.prix_hc+aboJour(D)),cx,cy+r0*.4);
    x.fillStyle=css('--doux');x.font=Math.round(Math.max(11,r0*.13))+'px sans-serif';
    x.fillText(D.depuis_minuit?"aujourd'hui":'depuis le démarrage',cx,cy+r0*.62);}
  if(!q.length){x.fillStyle=css('--doux');x.font='13px sans-serif';x.fillText('Collecte en cours (heure non reçue ou premier quart d\'heure)…',cx,cy+R*.75);}
}

// Paramètres
function majOption(){var o=$('r-option').value,hc=o=='1'||(o=='0'&&!(R&&R.optarif.indexOf('BASE')==0));
  document.querySelectorAll('.hcseul').forEach(e=>e.hidden=!hc);document.querySelectorAll('.baseseul').forEach(e=>e.hidden=hc)}
function remplir(r){R=r;
  $('r-nom').value=r.nom;$('r-option').value=String(r.option);
  $('r-auto').textContent='Selon le compteur ('+(!r.optarif?'pas encore lu':r.optarif.indexOf('BASE')==0?'Base':r.optarif.indexOf('HC')==0?'HP / HC':r.optarif)+')';
  $('r-hp').value=fr(r.prix_hp);$('r-hc').value=fr(r.prix_hc);$('r-base').value=fr(r.prix_base);
  $('r-abo').value=fr(r.abonnement);$('r-att').value=r.seuil_attention;$('r-ale').value=r.seuil_alerte;
  majOption();
}
$('b-reglages').onclick=()=>{fetch('/reglages').then(r=>r.json()).then(r=>{remplir(r);$('r-message').textContent='';$('dlg').showModal()})
  .catch(()=>alert('Paramètres indisponibles : l\'ESP32 ne répond pas.'))};
$('r-option').onchange=majOption;
$('r-fermer').onclick=()=>$('dlg').close();
$('f-reglages').onsubmit=e=>{e.preventDefault();$('r-message').textContent='Enregistrement…';
  fetch('/reglages',{method:'POST',body:new URLSearchParams(new FormData($('f-reglages')))})
  .then(r=>r.json().then(j=>[r.ok,j])).then(([ok,j])=>{
    if(!ok){$('r-message').textContent=j.erreur||'Enregistrement refusé.';return}
    remplir(j);$('r-message').textContent='Enregistré.';maj();setTimeout(()=>$('dlg').close(),700)})
  .catch(()=>{$('r-message').textContent='L\'ESP32 ne répond pas.'})};

try{var v0=localStorage.getItem('linky.vue');if(v0=='circ')vue('circ')}catch(e){}
maj();histo();setInterval(maj,2000);setInterval(histo,30000);
window.addEventListener('resize',dessine);
</script></body></html>
)rawliteral";

void pageAccueil() {
  server.send_P(200, "text/html; charset=utf-8", PAGE);
}

void pageJson() {
  float jHC = 0, jHP = 0;
  if (hchcDebut >= 0 && hchc >= 0) jHC = (hchc - hchcDebut) / 1000.0;
  if (hchpDebut >= 0 && hchp >= 0) jHP = (hchp - hchpDebut) / 1000.0;
  unsigned long age = derniereLigne ? (millis() - derniereLigne) / 1000 : 9999;

  String j = "{";
  j += "\"version\":\"" + String(VERSION_FIRMWARE) + "\",";
  j += "\"nom\":\"" + jsonTexte(String(reglages.nom)) + "\",";
  j += "\"papp\":" + String(papp) + ",";
  j += "\"iinst\":" + String(iinst) + ",";
  j += "\"hchc\":" + String(hchc) + ",";
  j += "\"hchp\":" + String(hchp) + ",";
  j += "\"isousc\":" + String(isousc) + ",";
  j += "\"ptec\":\"" + jsonTexte(ptec) + "\",";
  j += "\"optarif\":\"" + jsonTexte(optarif) + "\",";
  j += "\"heures_creuses\":" + String(heuresCreuses() ? "true" : "false") + ",";
  j += "\"jour_hc\":" + String(jHC, 3) + ",";
  j += "\"jour_hp\":" + String(jHP, 3) + ",";
  j += "\"prix_hp\":" + String(prixHp(), 4) + ",";
  j += "\"prix_hc\":" + String(prixHc(), 4) + ",";
  j += "\"abonnement\":" + String(reglages.abonnement, 2) + ",";
  j += "\"seuil_attention\":" + String(reglages.seuilAttention) + ",";
  j += "\"seuil_alerte\":" + String(reglages.seuilAlerte) + ",";
  j += "\"depuis_minuit\":" + String(depuisMinuit ? "true" : "false") + ",";
  j += "\"talon_nuit\":" + String(talonNuit) + ",";
  j += "\"talon_en_cours\":" + String(talonEnCours) + ",";
  j += "\"age_s\":" + String(age) + ",";
  j += "\"lignes_ok\":" + String(lignesOK) + ",";
  j += "\"erreurs\":" + String(erreursChecksum) + ",";
  j += "\"octets\":" + String(octetsRecus) + ",";
  j += "\"brut\":\"" + jsonTexte(brut) + "\",";
  j += "\"jours\":[";
  for (int i = 0; i < nbJours; i++) {
    if (i) j += ",";
    j += "{\"d\":\"" + String(jours[i].date) + "\",\"hp\":" + String(jours[i].hp, 3)
       + ",\"hc\":" + String(jours[i].hc, 3) + ",\"p\":" + String(jours[i].partiel ? "true" : "false") + "}";
  }
  j += "]}";
  server.send(200, "application/json", j);
}

String quartJson(uint32_t debut, long va, long eHp, long eHc) {
  return "[" + String((unsigned long)debut) + "," + String(va) + "," + String(eHp) + "," + String(eHc) + "]";
}

void pageHisto() {
  String j = "{\"min\":[";
  for (int i = 0; i < nbMin; i++) {
    if (i) j += ",";
    j += String(histoMin[(idxMin - nbMin + i + NB_MIN) % NB_MIN]);
  }
  j += "],\"quart\":[";
  for (int i = 0; i < nbQuart; i++) {
    if (i) j += ",";
    j += String(histoQuart[(idxQuart - nbQuart + i + NB_QUART) % NB_QUART]);
  }
  // Quarts d'heure detailles pour la vue circulaire : [debut (heure Unix), VA moyens, Wh HP, Wh HC]
  j += "],\"q\":[";
  for (int i = 0; i < nbQuart; i++) {
    int k = (idxQuart - nbQuart + i + NB_QUART) % NB_QUART;
    if (i) j += ",";
    j += quartJson(quartDebut[k], histoQuart[k], quartHp[k], quartHc[k]);
  }
  // Quart d'heure en cours, minute en cours comprise
  long somme = sommeQuart, n = nbDansQuart;
  if (nbPapp > 0) { somme += sommePapp / nbPapp; n++; }
  j += "],\"en_cours\":" + quartJson(debutQuart, n > 0 ? somme / n : -1,
                                     energieDepuis(hchpQuart, hchp), energieDepuis(hchcQuart, hchc));
  j += ",\"maintenant\":" + String((unsigned long)heureUnix()) + "}";
  server.send(200, "application/json", j);
}

// ==================================================================
//  Parametres : GET /reglages (lecture), POST /reglages (enregistrement)
// ==================================================================

String jsonReglages() {
  String j = "{";
  j += "\"nom\":\"" + jsonTexte(String(reglages.nom)) + "\",";
  j += "\"option\":" + String(reglages.option) + ",";
  j += "\"optarif\":\"" + jsonTexte(optarif) + "\",";
  j += "\"heures_creuses\":" + String(heuresCreuses() ? "true" : "false") + ",";
  j += "\"prix_hp\":" + String(reglages.prixHp, 4) + ",";
  j += "\"prix_hc\":" + String(reglages.prixHc, 4) + ",";
  j += "\"prix_base\":" + String(reglages.prixBase, 4) + ",";
  j += "\"abonnement\":" + String(reglages.abonnement, 2) + ",";
  j += "\"seuil_attention\":" + String(reglages.seuilAttention) + ",";
  j += "\"seuil_alerte\":" + String(reglages.seuilAlerte) + "}";
  return j;
}

void pageReglages() {
  server.send(200, "application/json", jsonReglages());
}

void refuser(const String& message) {
  server.send(400, "application/json", "{\"erreur\":\"" + jsonTexte(message) + "\"}");
}

/** Lit un nombre envoye par le formulaire (virgule acceptee) ; false s'il manque ou sort de [mini, maxi]. */
bool lireNombre(const char* nom, float mini, float maxi, float& v) {
  if (!server.hasArg(nom)) return false;
  String s = server.arg(nom);
  s.trim();
  s.replace(",", ".");
  if (s.length() == 0) return false;
  char* fin = nullptr;
  float x = strtof(s.c_str(), &fin);
  if (fin == nullptr || *fin != 0 || isnan(x) || x < mini || x > maxi) return false;
  v = x;
  return true;
}

void enregistrerReglages() {
  Reglages r = reglages;

  String nom = server.arg("nom");
  nom.trim();
  String propre = "";
  for (unsigned int i = 0; i < nom.length(); i++) {
    if ((unsigned char)nom.charAt(i) >= 32) propre += nom.charAt(i);   // sans caracteres de controle
  }
  if (propre.length() >= sizeof(r.nom)) return refuser("Le nom du logement est trop long.");

  long option = server.arg("option").toInt();
  if (option < 0 || option > 2) return refuser("Option tarifaire invalide.");

  float hp, hc, base, abo, att, ale;
  if (!lireNombre("prix_hp", 0, 10, hp) || !lireNombre("prix_hc", 0, 10, hc) || !lireNombre("prix_base", 0, 10, base))
    return refuser("Prix du kWh invalide (de 0 à 10 €).");
  if (!lireNombre("abonnement", 0, 1000, abo)) return refuser("Abonnement invalide (de 0 à 1 000 € par mois).");
  if (!lireNombre("seuil_attention", 0, 50000, att) || !lireNombre("seuil_alerte", 0, 50000, ale))
    return refuser("Seuil invalide (de 0 à 50 000 VA).");
  if (att > ale) return refuser("Le seuil d'attention doit être inférieur au seuil d'alerte.");

  memset(r.nom, 0, sizeof(r.nom));
  strncpy(r.nom, propre.c_str(), sizeof(r.nom) - 1);
  r.option = (uint8_t)option;
  r.prixHp = hp;
  r.prixHc = hc;
  r.prixBase = base;
  r.abonnement = abo;
  r.seuilAttention = (long)(att + 0.5f);
  r.seuilAlerte = (long)(ale + 0.5f);
  reglages = r;
  sauverReglages();
  server.send(200, "application/json", jsonReglages());
}

// ==================================================================
//  Demarrage
// ==================================================================

void setup() {
  Serial.begin(115200);
  Serial2.begin(1200, SERIAL_7E1, PIN_TIC, -1);
  Serial.println();
  Serial.printf("Compteur TIC Linky - demarrage (version interface %s)\n", VERSION_FIRMWARE);

  chargerJours();
  chargerReglages();
  Serial.printf("Historique : %d jour(s) en memoire\n", nbJours);

  WiFi.mode(WIFI_STA);
  WiFi.setHostname("linky");
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Connexion Wi-Fi");
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 20000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("Connecte. Adresse IP : ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("Wi-Fi non connecte (la lecture TIC continue, nouvel essai plus tard)");
  }

  configTzTime("CET-1CEST,M3.5.0,M10.5.0/3", "pool.ntp.org", "time.google.com");

  ArduinoOTA.setHostname("linky");
  ArduinoOTA.begin();
  MDNS.addService("http", "tcp", 80);

  server.on("/", pageAccueil);
  server.on("/json", pageJson);
  server.on("/histo", pageHisto);
  server.on("/reglages", HTTP_GET, pageReglages);
  server.on("/reglages", HTTP_POST, enregistrerReglages);
  server.begin();
  Serial.println("Page web : http://linky.local");

  debutMinute = millis();
}

// ==================================================================
//  Boucle principale
// ==================================================================

void loop() {
  lireTIC();
  majJour();
  majHistorique();
  server.handleClient();
  ArduinoOTA.handle();

  static unsigned long dernierCheck = 0;
  if (millis() - dernierCheck > 30000) {
    dernierCheck = millis();
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("Wi-Fi perdu, reconnexion...");
      WiFi.reconnect();
    }
  }

  static unsigned long dernierLog = 0;
  if (millis() - dernierLog > 10000) {
    dernierLog = millis();
    Serial.printf("PAPP %ld VA | IINST %ld A | PTEC %s | OK %lu | err %lu | octets %lu\n",
                  papp, iinst, ptec.c_str(), lignesOK, erreursChecksum, octetsRecus);
  }
}
