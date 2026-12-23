# Lin-Kycout — contexte du projet

Ce fichier donne à un agent de code (ou à moi-même plus tard) tout le contexte nécessaire pour reprendre le projet.

## L'utilisateur

- Klm, électricien éclairagiste, bon niveau en installation électrique (NF C 15-100), bricoleur en électronique, **notions partielles en code**.
- **Expliquer les choses**, en français, sans supposer un niveau de développeur professionnel. Donner les commandes complètes, dire où cliquer, et pourquoi.
- Poste de travail : **macOS**, **IDE Arduino 2.x** pour l'ESP32. Un NAS sous **OpenMediaVault** (OMV) avec Docker est disponible. Un poste Linux sert aussi au développement.
- Il développe déjà en **TypeScript** (projet runKLMrun) : c'est le langage naturel pour l'application.

## Objectif

Suivre la consommation électrique de la maison en temps réel, pour comprendre et réduire la facture.
Contrat : Tarif Bleu EDF, **HP/HC, 9 kVA** (ISOUSC = 45 A).
Prix au 1er août 2026 : HP 0,2142 €/kWh, HC 0,1589 €/kWh TTC. Abonnement : 19,88 €/mois TTC.

**Prochaine étape : développer ma propre interface** (pas Home Assistant, pas Grafana).

## Architecture cible

```
Linky (TIC) → PC817C → ESP32 (capteur) → Wi-Fi → NAS (Docker) → application maison → affichages
```

- **ESP32 = capteur** : lit la TIC, vérifie les sommes de contrôle, expose les données. Il doit rester simple et fiable.
- **NAS** : stockage longue durée et application. Les données de l'ESP32 sont perdues à chaque redémarrage, sauf l'historique des 7 jours.
- **Affichages** : téléphone, ordinateur, tablette murale, éventuellement un écran e-ink (ESP-NOW ou MQTT).
- La page web de l'ESP32 reste comme **affichage de secours**.

Décisions prises (11/12/2026), voir `app/README.md` :

1. **Transport** : le NAS interroge `/json` toutes les 5 s, sans modifier l'ESP32 ; après un trou de collecte, il lit `/histo` pour reconstituer les minutes manquantes (`app/src/server/rattrapage.ts`). MQTT reste possible plus tard.
2. **Stockage** : SQLite (`node:sqlite`, intégré à Node), avec les mesures brutes et un agrégat par minute.
3. **Application** : un seul conteneur Node 24 sur le NAS (OMV), qui assure la collecte, l'API et le tableau de bord. Le serveur est en TypeScript exécuté directement par Node ; le tableau de bord est en TypeScript compilé, sans framework ni bibliothèque de graphiques.
4. **Couleurs** : aucune couleur imposée. On reprend le sélecteur de 16 thèmes de runKLMrun (`app/src/web/themes.ts`), et les graphiques dérivent leurs couleurs de l'accent du thème : HP = accent, HC = teinte opposée calculée par `app/src/web/couleurs.ts` (contraste ≥ 3 sur le fond, bien distincte de HP).

## Matériel (état au 11/12/2026 : fonctionne, 0 erreur)

| Élément | Valeur |
|---|---|
| Microcontrôleur | ESP32-WROOM-32D DevKit (puce ESP32-D0WD-V3) |
| Optocoupleur | PC817C |
| Résistance côté Linky | **500 Ω** (deux 1 kΩ en parallèle). Avec 1 kΩ, ça ne marche pas : la ligne ne descend pas assez |
| Protection LED PC817 | LED témoin montée tête-bêche (au lieu d'une 1N4148) |
| Rappel | 4,7 kΩ vers 3V3 |
| Entrée ESP32 | **GPIO16** (D16 / RX2) |
| Montage | soudé sur plaque à trous |
| Alimentation | USB 5 V |
| Pince de courant (en réserve, pas encore câblée) | **SCT-013-030** (tore ouvrant 30 A, sortie tension 1 V) sur la phase, lue par l'ESP32 via une carte **ADS1115** (convertisseur 16 bits, I2C) |

Câblage (voir `docs/schema_tic.png`) :

```
I1 ──[500 Ω]──┬── PC817 broche 1 (anode)
              │  LED témoin tête-bêche (cathode côté broche 1)
I2 ───────────┴── PC817 broche 2 (cathode)
3V3 ──[4,7 kΩ]──┬── PC817 broche 4 (collecteur) ── GPIO16
GND ────────────── PC817 broche 3 (émetteur)
```

Brochage du PC817 vu de dessus : point en haut à gauche = 1, puis **sens inverse des aiguilles d'une montre** (1 haut-gauche, 2 bas-gauche, 3 bas-droite, 4 haut-droite).

## TIC Linky (mode historique, actif par défaut)

- 1200 bauds, 7 bits, parité paire, 1 bit de stop (`SERIAL_7E1`).
- Trame : STX (0x02) … ETX (0x03). Chaque ligne : LF (0x0A) `ETIQUETTE` SP `VALEUR` SP `CHECKSUM` CR (0x0D).
- Checksum (mode historique) : `((somme des caractères de ETIQUETTE + SP + VALEUR) & 0x3F) + 0x20`.
- Étiquettes reçues chez nous : `ADCO`, `OPTARIF` (HC..), `ISOUSC` (45), `HCHC`, `HCHP` (index en Wh), `PTEC` (HP.. / HC..), `IINST` (A), `IMAX` (90), `PAPP` (VA, puissance **apparente**), `HHPHC` (A), `MOTDETAT`.
- Horaires HC : **0 h 50 – 7 h 20 et 14 h 20 – 15 h 50**, soit 8 h par jour (dont un créneau l'après-midi). Annoncés par EDF (valables jusqu'au 31/12/2026) et **confirmés par le compteur le 12/12/2026** : relevé complet des bascules PTEC par l'application (`/api/plages`, infobulle de l'indicateur HP / HC).
- Ils peuvent changer en 2027 (réforme des heures creuses d'Enedis) : l'application les relève elle-même sur les 14 derniers jours, rien n'est écrit en dur.
- Ne pas écrire le nom du domicile dans le dépôt : il se saisit dans l'application (Réglages → Logement, enregistré dans la base du NAS).
- Ne pas publier la valeur `ADCO` (identifiant du compteur) dans un dépôt public.

## Firmware actuel

Fichier : `firmware/linky_ESP32_interface/linky_ESP32_interface.ino` (Arduino, C++).

- Réglages IDE : carte **ESP32 Dev Module**, **Upload Speed 115200** (921600 échoue), port `/dev/cu.usbserial-…` ou port réseau « linky » (OTA).
- Wi-Fi : identifiants à renseigner dans la partie « A MODIFIER ». **Ne jamais committer les vrais identifiants** : les mettre plus tard dans un fichier `secrets.h` ignoré par git.
- Réseau : nom d'hôte `linky`, IP actuelle **192.168.1.181** (DHCP, à fixer dans la box si possible).
- Heure : NTP, fuseau `CET-1CEST,M3.5.0,M10.5.0/3`.
- Mémoire permanente (`Preferences`, espace `linky`) : historique des 7 derniers jours et paramètres du logement.

### Adresses HTTP exposées

`GET /` : page web (HTML/CSS/JS intégrés, mode sombre automatique).

`GET /json` : valeurs instantanées, interrogée toutes les 2 s par la page.

```json
{
  "version": "0.20.0", "nom": "",
  "papp": 2030, "iinst": 8, "hchc": 6948731, "hchp": 10090675, "isousc": 45,
  "ptec": "HC..", "optarif": "HC..", "heures_creuses": true,
  "jour_hc": 3.412, "jour_hp": 5.210,
  "prix_hp": 0.2142, "prix_hc": 0.1589, "abonnement": 19.88,
  "seuil_attention": 4500, "seuil_alerte": 7000,
  "depuis_minuit": true,
  "talon_nuit": 180, "talon_en_cours": -1,
  "age_s": 1, "lignes_ok": 310, "erreurs": 0, "octets": 4791,
  "brut": "HCHC 006948731 ,..HCHP",
  "jours": [ { "d": "10/12", "hp": 9.9, "hc": 6.4, "p": false } ]
}
```

- `-1` = valeur pas encore reçue.
- `jour_hp` / `jour_hc` en kWh depuis minuit (ou depuis le démarrage si `depuis_minuit` = false).
- `talon_nuit` : minimum des moyennes minute entre 1 h et 5 h (VA).
- `age_s` : secondes depuis la dernière ligne TIC valide (9999 = jamais).
- Option Base (`OPTARIF` = `BASE`) : l'index `BASE` est dans `hchp`, `hchc` vaut 0, `ptec` vaut `TH..`, `heures_creuses` = false, `prix_hp` = `prix_hc` = prix unique.
- `prix_*`, `abonnement`, `seuil_*`, `nom` : paramètres saisis sur la page (bouton ⚙), sinon valeurs par défaut du code.

⚠ Le firmware actuellement téléversé (constaté le 11/12/2026) est une version antérieure à celle du dépôt : son `/json` ne contient ni `prix_*`, ni `seuil_*`, ni `jours`, mais contient `cout_jour`. L'application n'utilise que `papp`, `iinst`, `hchc`, `hchp`, `isousc`, `ptec`, `age_s`, `erreurs` et `lignes_ok`, qui sont présents dans les deux versions.

`GET /histo` : `{ "min": [60 valeurs max, 1/minute], "quart": [96 valeurs max, 1/15 min], "q": [[début (heure Unix), VA, Wh HP, Wh HC], …], "en_cours": [idem, quart d'heure en cours], "maintenant": heure Unix }`, du plus ancien au plus récent, en VA, `-1` = pas de donnée. Les quarts d'heure sont calés sur l'horloge (00, 15, 30, 45) dès que l'heure NTP est reçue (début 0 avant). Perdus à chaque redémarrage.

`GET /reglages` : paramètres du logement (`nom`, `option` 0 = selon le compteur / 1 = heures creuses / 2 = base, `optarif`, `heures_creuses`, `prix_hp`, `prix_hc`, `prix_base`, `abonnement`, `seuil_attention`, `seuil_alerte`). `POST /reglages` (formulaire, virgule décimale acceptée) : enregistre dans la mémoire permanente (`Preferences`, clé `reglages`) ; erreur 400 `{ "erreur": "…" }` si une valeur est invalide.

### Repères de bon fonctionnement

- `octets` augmente d'environ 100 par seconde ; `erreurs` reste à 0.
- Moniteur série (USB, 115200 bauds) : une ligne de résumé toutes les 10 s.

## Pièges déjà rencontrés (ne pas refaire)

- YAML ESPHome collé dans l'IDE Arduino → erreurs de compilation. Le projet est en **Arduino C++**, pas ESPHome.
- Ne pas confondre les fichiers : la version ESP8266 (`archive/compteur_linky_8266`) inclut `ESP8266WiFi.h` et ne compile pas pour un ESP32.
- Breadboard → faux contacts ; multimètre défectueux → mesures fausses ; court-circuit d'une pointe de multimètre → un ESP32 détruit (tenir la pointe noire avec une pince crocodile).
- Mesurer entre broche 2 (côté Linky) et broche 4 (côté ESP32) n'a pas de sens : l'optocoupleur isole les deux côtés.

## Autres éléments de contexte

- Maison en rénovation, conso ~3 550 kWh/an. Radiateur chambre Bestherm ARIA 2 kW : ~3,7 kWh/jour mesurés. NAS 5 disques : ~1 kWh/jour. Chauffe-eau 200 L sur horloge mécanique, en HC.
- Une seconde cuisine et une voiture électrique sont envisagées : garder 9 kVA.
- Synthèse complète : document personnel conservé hors du dépôt (ne pas l’y ajouter).

## Organisation du dépôt

```
AGENTS.md                         ce fichier
CLAUDE.md                         renvoie vers AGENTS.md
README.md                         présentation courte
firmware/linky_ESP32_interface/   firmware actuel (à téléverser)
firmware/archive/                 versions précédentes (diagnostic, ESP8266)
docs/                             schéma de câblage, Lin-Kycout.odt (fonctionnement et mise en place)
app/                              application TypeScript (collecte + tableau de bord, Docker)
```
