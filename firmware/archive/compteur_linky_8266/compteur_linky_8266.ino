/*
  Compteur TIC Linky - ESP8266 (NodeMCU ESP-12E) + PC817C
  Version avec diagnostic (compteur d'octets + caracteres bruts)

  Carte dans l'IDE Arduino : "NodeMCU 1.0 (ESP-12E Module)"
  Lecture de la teleinformation (mode historique, 1200 bauds 7E1)
  par port serie logiciel sur D5 (GPIO14)
  Page web : http://linky.local  (ou l'adresse IP affichee dans le moniteur serie)
  Donnees brutes : http://linky.local/json
*/

#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <ESP8266mDNS.h>
#include <ArduinoOTA.h>
#include <SoftwareSerial.h>
#include <time.h>

// ================== A MODIFIER ==================
const char* WIFI_SSID = "TON_WIFI";
const char* WIFI_PASS = "TON_MOT_DE_PASSE";
const float PRIX_HP = 0.2142;   // EUR/kWh TTC heures pleines (Tarif Bleu, aout 2026)
const float PRIX_HC = 0.1589;   // EUR/kWh TTC heures creuses
// ================================================

const int PIN_TIC = 14;          // sortie du PC817 (broche 4, collecteur) -> D5 (GPIO14)

ESP8266WebServer server(80);
SoftwareSerial tic;              // port serie logiciel pour la TIC

// ---- Valeurs lues sur la TIC ----
long   papp   = -1;   // puissance apparente (VA)
long   iinst  = -1;   // courant instantane (A)
long   hchc   = -1;   // index heures creuses (Wh)
long   hchp   = -1;   // index heures pleines (Wh)
long   isousc = -1;   // intensite souscrite (A)
String ptec   = "";   // periode tarifaire en cours (HP.. / HC..)

unsigned long derniereLigne = 0;   // moment de la derniere ligne valide (millis)
unsigned long lignesOK = 0;
unsigned long erreursChecksum = 0;

// ---- Diagnostic ----
unsigned long octetsRecus = 0;     // nombre total de caracteres recus sur le GPIO16
String brut = "";                  // les 60 derniers caracteres recus (illisibles remplaces par '.')

// ---- Conso du jour ----
long hchcDebut = -1, hchpDebut = -1;
int  jourDebut = -1;
bool depuisMinuit = false;          // false = compte depuis le demarrage de l'ESP32

// ---- Lecture des lignes TIC ----
String ligne;
bool dansLigne = false;

// Verifie la somme de controle d'une ligne "ETIQUETTE VALEUR C"
bool checksumOK(const String& l) {
  int n = l.length();
  if (n < 4) return false;
  if (l.charAt(n - 2) != ' ') return false;
  unsigned int somme = 0;
  for (int i = 0; i < n - 2; i++) somme += (unsigned char)l.charAt(i);
  char attendu = (char)((somme & 0x3F) + 0x20);
  return l.charAt(n - 1) == attendu;
}

// Decode une ligne valide et range la valeur
void traiterLigne(const String& l) {
  if (!checksumOK(l)) { erreursChecksum++; return; }
  String data = l.substring(0, l.length() - 2);
  int sp = data.indexOf(' ');
  if (sp < 0) return;
  String etiquette = data.substring(0, sp);
  String valeur    = data.substring(sp + 1);

  lignesOK++;
  derniereLigne = millis();

  if      (etiquette == "PAPP")   papp   = valeur.toInt();
  else if (etiquette == "IINST")  iinst  = valeur.toInt();
  else if (etiquette == "HCHC")   hchc   = valeur.toInt();
  else if (etiquette == "HCHP")   hchp   = valeur.toInt();
  else if (etiquette == "ISOUSC") isousc = valeur.toInt();
  else if (etiquette == "PTEC")   ptec   = valeur;
}

// Lit les caracteres recus et reconstitue les lignes
void lireTIC() {
  while (tic.available()) {
    char c = tic.read() & 0x7F;              // 7 bits utiles

    // Diagnostic : on compte et on garde les derniers caracteres
    octetsRecus++;
    if (brut.length() > 60) brut.remove(0, 1);
    brut += (c >= 32 && c < 127) ? c : '.';

    if (c == 0x0A) {                             // LF : debut de ligne
      ligne = "";
      dansLigne = true;
    } else if (c == 0x0D) {                      // CR : fin de ligne
      if (dansLigne) traiterLigne(ligne);
      dansLigne = false;
    } else if (c == 0x02 || c == 0x03 || c == 0x04) {
      dansLigne = false;                         // debut / fin / interruption de trame
    } else if (dansLigne) {
      if (ligne.length() < 40) ligne += c;
      else dansLigne = false;                    // ligne trop longue = erreur
    }
  }
}

// Remet la conso du jour a zero a minuit
void majJour() {
  static unsigned long dernierPassage = 0;
  if (millis() - dernierPassage < 5000) return;
  dernierPassage = millis();

  if (hchc < 0 || hchp < 0) return;              // pas encore d'index recu

  time_t maintenant = time(nullptr);
  struct tm t;
  localtime_r(&maintenant, &t);
  if (maintenant > 1700000000) {                 // heure disponible (NTP)
    if (t.tm_mday != jourDebut) {
      if (jourDebut != -1) depuisMinuit = true;  // on a vraiment passe minuit
      jourDebut = t.tm_mday;
      hchcDebut = hchc;
      hchpDebut = hchp;
    }
  } else if (hchcDebut < 0) {                    // pas d'heure : on compte depuis le demarrage
    hchcDebut = hchc;
    hchpDebut = hchp;
  }
}

// Echappe les guillemets et antislash pour le JSON
String jsonTexte(const String& s) {
  String r = "";
  for (unsigned int i = 0; i < s.length(); i++) {
    char c = s.charAt(i);
    if (c == '"' || c == '\\') r += '\\';
    r += c;
  }
  return r;
}

// ---- Page web ----
const char PAGE[] PROGMEM = R"rawliteral(
<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Linky</title>
<style>
body{font-family:sans-serif;margin:0;padding:16px;background:#f4f4f2;color:#222}
h1{font-size:20px;margin:0 0 12px}
.grand{font-size:56px;font-weight:bold}
.carte{background:#fff;border-radius:12px;padding:14px;margin-bottom:12px}
.ligne{display:flex;justify-content:space-between;padding:4px 0}
.hc{color:#0f6e56}.hp{color:#a32d2d}.petit{font-size:12px;color:#777}
.brut{font-family:monospace;font-size:12px;word-break:break-all;background:#f4f4f2;padding:6px;border-radius:6px}
</style></head><body>
<h1>Compteur Linky</h1>
<div class="carte"><div class="petit">Puissance instantanee</div>
<div><span class="grand" id="papp">-</span> VA</div>
<div class="ligne"><span>Courant</span><span id="iinst">-</span></div>
<div class="ligne"><span>Periode</span><b id="ptec">-</b></div></div>
<div class="carte"><div class="petit" id="depuis">Aujourd'hui</div>
<div class="ligne"><span class="hp">Heures pleines</span><span id="jhp">-</span></div>
<div class="ligne"><span class="hc">Heures creuses</span><span id="jhc">-</span></div>
<div class="ligne"><b>Cout estime</b><b id="cout">-</b></div></div>
<div class="carte"><div class="petit">Index compteur</div>
<div class="ligne"><span>HP</span><span id="ihp">-</span></div>
<div class="ligne"><span>HC</span><span id="ihc">-</span></div></div>
<div class="carte"><div class="petit">Diagnostic</div>
<div class="ligne"><span>Caracteres recus</span><span id="octets">-</span></div>
<div class="ligne"><span>Lignes valides</span><span id="lok">-</span></div>
<div class="ligne"><span>Erreurs</span><span id="err">-</span></div>
<div class="petit">Derniers caracteres recus :</div>
<div class="brut" id="brut">-</div></div>
<div class="petit" id="etat">-</div>
<script>
function maj(){fetch('/json').then(r=>r.json()).then(d=>{
document.getElementById('papp').textContent=d.papp<0?'-':d.papp;
document.getElementById('iinst').textContent=d.iinst<0?'-':d.iinst+' A';
document.getElementById('ptec').textContent=d.ptec.startsWith('HC')?'Heures creuses':(d.ptec?'Heures pleines':'-');
document.getElementById('ptec').className=d.ptec.startsWith('HC')?'hc':'hp';
document.getElementById('jhp').textContent=d.jour_hp.toFixed(2)+' kWh';
document.getElementById('jhc').textContent=d.jour_hc.toFixed(2)+' kWh';
document.getElementById('cout').textContent=d.cout_jour.toFixed(2)+' EUR';
document.getElementById('depuis').textContent=d.depuis_minuit?"Aujourd'hui (depuis minuit)":"Depuis le demarrage de l'ESP32";
document.getElementById('ihp').textContent=d.hchp<0?'-':(d.hchp/1000).toFixed(1)+' kWh';
document.getElementById('ihc').textContent=d.hchc<0?'-':(d.hchc/1000).toFixed(1)+' kWh';
document.getElementById('octets').textContent=d.octets;
document.getElementById('lok').textContent=d.lignes_ok;
document.getElementById('err').textContent=d.erreurs;
document.getElementById('brut').textContent=d.brut||'(rien)';
document.getElementById('etat').textContent='Derniere ligne valide il y a '+d.age_s+' s';
}).catch(()=>{document.getElementById('etat').textContent='Connexion perdue';});}
maj();setInterval(maj,2000);
</script></body></html>
)rawliteral";

void pageAccueil() {
  server.send_P(200, "text/html; charset=utf-8", PAGE);
}

void pageJson() {
  float jHC = 0, jHP = 0;
  if (hchcDebut >= 0 && hchc >= 0) jHC = (hchc - hchcDebut) / 1000.0;
  if (hchpDebut >= 0 && hchp >= 0) jHP = (hchp - hchpDebut) / 1000.0;
  float cout = jHC * PRIX_HC + jHP * PRIX_HP;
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
  j += "\"cout_jour\":" + String(cout, 2) + ",";
  j += "\"depuis_minuit\":" + String(depuisMinuit ? "true" : "false") + ",";
  j += "\"age_s\":" + String(age) + ",";
  j += "\"lignes_ok\":" + String(lignesOK) + ",";
  j += "\"erreurs\":" + String(erreursChecksum) + ",";
  j += "\"octets\":" + String(octetsRecus) + ",";
  j += "\"brut\":\"" + jsonTexte(brut) + "\"";
  j += "}";
  server.send(200, "application/json", j);
}

// ---- Demarrage ----
void setup() {
  Serial.begin(115200);
  tic.begin(1200, SWSERIAL_7E1, PIN_TIC, -1, false, 256);   // TIC : RX = D5, pas de TX
  Serial.println();
  Serial.println("Compteur TIC Linky ESP8266 - demarrage (version diagnostic)");

  WiFi.mode(WIFI_STA);
  WiFi.hostname("linky");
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

  // Heure francaise (pour remettre la conso du jour a zero a minuit)
  configTime("CET-1CEST,M3.5.0,M10.5.0/3", "pool.ntp.org", "time.google.com");

  // Mise a jour par Wi-Fi + nom linky.local
  ArduinoOTA.setHostname("linky");
  ArduinoOTA.begin();
  MDNS.addService("http", "tcp", 80);

  server.on("/", pageAccueil);
  server.on("/json", pageJson);
  server.begin();
  Serial.println("Page web : http://linky.local");
}

// ---- Boucle principale ----
void loop() {
  lireTIC();
  majJour();
  server.handleClient();
  ArduinoOTA.handle();
  MDNS.update();

  // Reconnexion Wi-Fi si coupure
  static unsigned long dernierCheck = 0;
  if (millis() - dernierCheck > 30000) {
    dernierCheck = millis();
    if (WiFi.status() != WL_CONNECTED) {
      Serial.println("Wi-Fi perdu, reconnexion...");
      WiFi.reconnect();
    }
  }

  // Resume + diagnostic dans le moniteur serie toutes les 5 s
  static unsigned long dernierLog = 0;
  if (millis() - dernierLog > 5000) {
    dernierLog = millis();
    Serial.printf("PAPP %ld VA | IINST %ld A | PTEC %s | OK %lu | err %lu | octets %lu\n",
                  papp, iinst, ptec.c_str(), lignesOK, erreursChecksum, octetsRecus);
    Serial.println("Brut : " + brut);
  }
}
