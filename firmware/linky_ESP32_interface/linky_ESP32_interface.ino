/*
  Compteur TIC Linky - ESP32 + PC817C
  Version "interface" : page web complete

  - Puissance en direct avec alerte de seuil et jauge par rapport a l'abonnement
  - Graphique de la derniere heure (1 point / minute) et des dernieres 24 h (1 point / 15 min)
  - Conso et cout du jour (HP / HC)
  - Talon de nuit (puissance mini entre 1 h et 5 h)
  - Historique des 7 derniers jours, conserve meme apres une coupure de courant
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
const float PRIX_HP = 0.2142;        // EUR/kWh TTC heures pleines (Tarif Bleu, aout 2026)
const float PRIX_HC = 0.1589;        // EUR/kWh TTC heures creuses
const long  SEUIL_ATTENTION = 4500;  // VA : affichage orange au-dessus
const long  SEUIL_ALERTE    = 7000;  // VA : affichage rouge au-dessus
// ================================================

const int PIN_TIC = 16;              // sortie du PC817 (broche 4, collecteur) -> GPIO16 (D16)

WebServer server(80);
Preferences prefs;                   // memoire permanente (historique des jours)

// ---- Valeurs lues sur la TIC ----
long   papp   = -1;   // puissance apparente (VA)
long   iinst  = -1;   // courant instantane (A)
long   hchc   = -1;   // index heures creuses (Wh)
long   hchp   = -1;   // index heures pleines (Wh)
long   isousc = -1;   // intensite souscrite (A)
String ptec   = "";   // periode tarifaire en cours (HP.. / HC..)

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

const int NB_QUART = 96;             // dernieres 24 h, 1 point par quart d'heure
int  histoQuart[NB_QUART];
int  idxQuart = 0, nbQuart = 0;
long sommeQuart = 0;
int  nbDansQuart = 0, minutesDansQuart = 0;

// ---- Talon de nuit ----
long talonEnCours = -1;              // mini de la nuit en cours (entre 1 h et 5 h)
long talonNuit = -1;                 // mini de la derniere nuit complete

// ---- Historique des jours (memoire permanente) ----
struct Jour {
  char  date[6];                     // "JJ/MM"
  float hp;                          // kWh heures pleines
  float hc;                          // kWh heures creuses
  bool  partiel;                     // true si la journee n'a pas ete mesuree en entier
};
const int NB_JOURS = 7;
Jour jours[NB_JOURS];
int  nbJours = 0;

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
  else if (etiquette == "IINST")  iinst  = valeur.toInt();
  else if (etiquette == "HCHC")   hchc   = valeur.toInt();
  else if (etiquette == "HCHP")   hchp   = valeur.toInt();
  else if (etiquette == "ISOUSC") isousc = valeur.toInt();
  else if (etiquette == "PTEC")   ptec   = valeur;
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

  // Dernieres 24 h (moyenne de 15 minutes)
  if (moyenne >= 0) { sommeQuart += moyenne; nbDansQuart++; }
  minutesDansQuart++;
  if (minutesDansQuart >= 15) {
    histoQuart[idxQuart] = (nbDansQuart > 0) ? (int)(sommeQuart / nbDansQuart) : -1;
    idxQuart = (idxQuart + 1) % NB_QUART;
    if (nbQuart < NB_QUART) nbQuart++;
    sommeQuart = 0;
    nbDansQuart = 0;
    minutesDansQuart = 0;
  }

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
    r += c;
  }
  return r;
}

const char PAGE[] PROGMEM = R"rawliteral(
<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Linky</title>
<style>
:root{--fond:#f4f4f2;--carte:#fff;--texte:#222;--doux:#777;--trait:#e2e2dd;--hp:#a32d2d;--hc:#0f6e56;--accent:#185fa5;--orange:#ba7517;--rouge:#c0392b}
@media (prefers-color-scheme:dark){:root{--fond:#161616;--carte:#232323;--texte:#eee;--doux:#999;--trait:#3a3a3a;--hp:#f09595;--hc:#5dcaa5;--accent:#85b7eb;--orange:#ef9f27;--rouge:#f07060}}
*{box-sizing:border-box}
body{font-family:-apple-system,system-ui,sans-serif;margin:0;padding:14px;background:var(--fond);color:var(--texte);max-width:720px;margin:auto}
h1{font-size:19px;margin:4px 0 12px;display:flex;justify-content:space-between;align-items:center}
.pastille{font-size:13px;padding:4px 10px;border-radius:20px;color:#fff;font-weight:600}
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
.onglets button{border:1px solid var(--trait);background:none;color:var(--texte);border-radius:8px;padding:3px 10px;font-size:13px}
.onglets button.actif{background:var(--accent);border-color:var(--accent);color:#fff}
canvas{width:100%;height:180px;display:block;margin-top:8px}
.deux{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.chiffre{font-size:26px;font-weight:700}
.barre{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--trait);margin-top:3px}
.jour{padding:6px 0;border-bottom:1px solid var(--trait)}
.jour:last-child{border-bottom:none}
.hp{color:var(--hp)}.hc{color:var(--hc)}
details summary{cursor:pointer;color:var(--doux);font-size:13px}
.brut{font-family:monospace;font-size:12px;word-break:break-all;background:var(--fond);padding:6px;border-radius:6px;margin-top:6px}
</style></head><body>

<h1>Compteur Linky <span class="pastille" id="periode">-</span></h1>

<div class="carte">
  <div class="titre">Puissance instantanee</div>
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
    <div><div class="petit hp">Heures pleines</div><div class="chiffre" id="jhp">-</div></div>
    <div><div class="petit hc">Heures creuses</div><div class="chiffre" id="jhc">-</div></div>
  </div>
  <div class="ligne" style="margin-top:8px"><b>Cout estime</b><b id="cout">-</b></div>
</div>

<div class="carte">
  <div class="titre">Talon de nuit (1 h - 5 h)</div>
  <div class="ligne"><span>Derniere nuit</span><b id="talon">-</b></div>
  <div class="ligne"><span>Nuit en cours</span><span id="talon2">-</span></div>
  <div class="petit" style="margin-top:6px">Ce qui consomme en permanence : box, NAS, frigo, veilles...</div>
</div>

<div class="carte">
  <div class="titre">7 derniers jours</div>
  <div id="jours"><div class="petit">Pas encore de journee complete enregistree.</div></div>
</div>

<div class="carte">
  <div class="titre">Index compteur</div>
  <div class="ligne"><span class="hp">Heures pleines</span><span id="ihp">-</span></div>
  <div class="ligne"><span class="hc">Heures creuses</span><span id="ihc">-</span></div>
</div>

<div class="carte">
  <details><summary>Diagnostic</summary>
  <div class="ligne"><span>Caracteres recus</span><span id="octets">-</span></div>
  <div class="ligne"><span>Lignes valides</span><span id="lok">-</span></div>
  <div class="ligne"><span>Erreurs</span><span id="err">-</span></div>
  <div class="ligne"><span>Derniere ligne valide</span><span id="age">-</span></div>
  <div class="brut" id="brut">-</div>
  </details>
</div>

<script>
var D=null,H=null,mode='1h';
function $(i){return document.getElementById(i)}
function css(v){return getComputedStyle(document.documentElement).getPropertyValue(v).trim()}
function kwh(x){return x.toFixed(2).replace('.',',')+' kWh'}
function eur(x){return x.toFixed(2).replace('.',',')+' EUR'}

function maj(){fetch('/json').then(r=>r.json()).then(d=>{D=d;
  var hc=d.ptec.startsWith('HC');
  $('periode').textContent=d.ptec?(hc?'Heures creuses':'Heures pleines'):'-';
  $('periode').style.background=d.ptec?(hc?css('--hc'):css('--hp')):'#999';
  var couleur=d.papp>=d.seuil_alerte?css('--rouge'):(d.papp>=d.seuil_attention?css('--orange'):css('--accent'));
  $('papp').textContent=d.papp<0?'-':d.papp.toLocaleString('fr-FR');
  $('papp').style.color=d.papp<0?'':couleur;
  $('courant').textContent=d.iinst<0?'-':d.iinst+' A sur '+d.isousc+' A souscrits';
  var max=d.isousc>0?d.isousc*200:9000, p=d.papp<0?0:Math.min(100,d.papp/max*100);
  $('jauge').style.width=p+'%';$('jauge').style.background=couleur;
  $('pourcent').textContent=d.papp<0?'':Math.round(p)+' % de l\'abonnement ('+(max/1000)+' kVA)';
  $('jhp').textContent=kwh(d.jour_hp);$('jhc').textContent=kwh(d.jour_hc);
  $('cout').textContent=eur(d.jour_hp*d.prix_hp+d.jour_hc*d.prix_hc);
  $('depuis').textContent=d.depuis_minuit?"Aujourd'hui (depuis minuit)":"Depuis le demarrage";
  $('talon').textContent=d.talon_nuit<0?'pas encore mesure':d.talon_nuit+' VA';
  $('talon2').textContent=d.talon_en_cours<0?'-':d.talon_en_cours+' VA';
  $('ihp').textContent=d.hchp<0?'-':(d.hchp/1000).toLocaleString('fr-FR',{minimumFractionDigits:1,maximumFractionDigits:1})+' kWh';
  $('ihc').textContent=d.hchc<0?'-':(d.hchc/1000).toLocaleString('fr-FR',{minimumFractionDigits:1,maximumFractionDigits:1})+' kWh';
  $('octets').textContent=d.octets;$('lok').textContent=d.lignes_ok;$('err').textContent=d.erreurs;
  $('age').textContent=d.age_s>=9999?'jamais':'il y a '+d.age_s+' s';
  $('brut').textContent=d.brut||'(rien)';
  jours(d);
}).catch(()=>{$('age').textContent='connexion perdue'});}

function jours(d){
  if(!d.jours.length)return;
  var max=0;d.jours.forEach(j=>{max=Math.max(max,j.hp+j.hc)});
  var h='';
  d.jours.slice().reverse().forEach(j=>{
    var t=j.hp+j.hc,c=j.hp*d.prix_hp+j.hc*d.prix_hc;
    h+='<div class="jour"><div class="ligne" style="border:none;padding:0"><span>'+j.d+(j.p?' <span class="petit">(partiel)</span>':'')+'</span><span><b>'+kwh(t)+'</b> &middot; '+eur(c)+'</span></div>'
     +'<div class="barre" style="width:'+(max>0?t/max*100:0)+'%"><div style="width:'+(t>0?j.hp/t*100:0)+'%;background:var(--hp)"></div><div style="flex:1;background:var(--hc)"></div></div></div>';
  });
  $('jours').innerHTML=h;
}

function histo(){fetch('/histo').then(r=>r.json()).then(h=>{H=h;dessine()})}

function choix(m){mode=m;$('b1h').className=m=='1h'?'actif':'';$('b24h').className=m=='24h'?'actif':'';dessine()}

function dessine(){
  if(!H)return;
  var v=mode=='1h'?H.min:H.quart, c=$('graphe'), r=window.devicePixelRatio||1;
  var W=c.clientWidth,Ht=c.clientHeight;c.width=W*r;c.height=Ht*r;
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
  if(!vals.length){x.textAlign='center';x.fillText('Donnees en cours de collecte...',g+larg/2,(bas+hh)/2);return;}
  var debut=n-v.length;
  function px(i){return g+larg*(debut+i)/(n-1)}
  function py(a){return bas-(bas-hh)*a/mx}
  x.strokeStyle=css('--accent');x.lineWidth=2;x.lineJoin='round';x.beginPath();var on=false;
  v.forEach((a,i)=>{if(a<0){on=false;return}if(!on){x.moveTo(px(i),py(a));on=true}else x.lineTo(px(i),py(a))});
  x.stroke();
  x.globalAlpha=.12;x.fillStyle=css('--accent');x.beginPath();on=false;var dern=0,prem=0;
  v.forEach((a,i)=>{if(a<0)return;if(!on){prem=i;x.moveTo(px(i),bas);x.lineTo(px(i),py(a));on=true}else x.lineTo(px(i),py(a));dern=i});
  x.lineTo(px(dern),bas);x.closePath();x.fill();x.globalAlpha=1;
}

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
  j += "\"papp\":" + String(papp) + ",";
  j += "\"iinst\":" + String(iinst) + ",";
  j += "\"hchc\":" + String(hchc) + ",";
  j += "\"hchp\":" + String(hchp) + ",";
  j += "\"isousc\":" + String(isousc) + ",";
  j += "\"ptec\":\"" + jsonTexte(ptec) + "\",";
  j += "\"jour_hc\":" + String(jHC, 3) + ",";
  j += "\"jour_hp\":" + String(jHP, 3) + ",";
  j += "\"prix_hp\":" + String(PRIX_HP, 4) + ",";
  j += "\"prix_hc\":" + String(PRIX_HC, 4) + ",";
  j += "\"seuil_attention\":" + String(SEUIL_ATTENTION) + ",";
  j += "\"seuil_alerte\":" + String(SEUIL_ALERTE) + ",";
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
  j += "]}";
  server.send(200, "application/json", j);
}

// ==================================================================
//  Demarrage
// ==================================================================

void setup() {
  Serial.begin(115200);
  Serial2.begin(1200, SERIAL_7E1, PIN_TIC, -1);
  Serial.println();
  Serial.println("Compteur TIC Linky - demarrage (version interface)");

  chargerJours();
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
