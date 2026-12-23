# Lin-Kycout

Suivi de la consommation électrique en temps réel à partir de la prise TIC du compteur Linky.

- **Capteur** : ESP32 + optocoupleur PC817C sur les bornes I1/I2 du Linky (mode historique).
- **Affichage local** : page web servie par l'ESP32 (`http://linky.local`), utilisable seule, sans NAS : onglets Général et Circulaire, paramètres du logement (option tarifaire, prix, abonnement, seuils) enregistrés dans l'ESP32.
- **Application** : collecte et tableau de bord en TypeScript, dans un conteneur Docker sur le NAS. Voir [app/README.md](app/README.md).

```
Linky (TIC) → PC817C → ESP32 → Wi-Fi → NAS (Docker) → tableau de bord (ordinateur, téléphone)
```

Tout le contexte technique est dans [AGENTS.md](AGENTS.md). Un document à imprimer ou à partager, qui décrit le fonctionnement et la mise en place, est dans [docs/Lin-Kycout.odt](docs/Lin-Kycout.odt).

![Vue circulaire en plein écran : les 24 dernières heures](app/public/captures/circulaire-plein-ecran.png)

| Tableau de bord complet | Répartition par appareil | Journal des événements |
|---|---|---|
| ![Tableau de bord complet](app/public/captures/complet.png) | ![Répartition par appareil](app/public/captures/repartition.png) | ![Journal des événements](app/public/captures/journal.png) |

Captures faites avec des données de démonstration. Description complète des affichages : [app/README.md](app/README.md#le-tableau-de-bord).

## 1. Matériel

| Élément | Référence / valeur | Rôle |
|---|---|---|
| Microcontrôleur | ESP32-WROOM-32D DevKit (« ESP32 Dev Module ») | lit la TIC, sert la page web et `/json` en Wi-Fi |
| Optocoupleur | **PC817C** (boîtier DIP-4) | isole le Linky de l'ESP32 |
| Résistance côté Linky | **500 Ω** = deux résistances de 1 kΩ en parallèle | limite le courant dans la LED du PC817 |
| LED témoin | LED quelconque (3 ou 5 mm) | montée **tête-bêche** sur la LED du PC817 : la protège en inverse et clignote quand la TIC émet |
| Résistance de rappel | **4,7 kΩ** | tire la sortie vers 3,3 V au repos |
| Support | plaque à trous, montage soudé | pas de breadboard : faux contacts |
| Fils | 2 fils souples vers le bornier TIC (I1, I2) | |
| Alimentation | chargeur USB 5 V + câble USB de l'ESP32 | le Linky n'alimente pas l'ESP32 |

## 2. Câblage

![Schéma de câblage TIC → PC817C → ESP32](docs/schema_tic.png)

```
I1 ──[500 Ω]──┬── PC817 broche 1 (anode)
              │  LED témoin tête-bêche (cathode côté broche 1)
I2 ───────────┴── PC817 broche 2 (cathode)

3V3 ──[4,7 kΩ]──┬── PC817 broche 4 (collecteur) ── GPIO16 (D16 / RX2)
GND ────────────── PC817 broche 3 (émetteur)
```

| De | Vers |
|---|---|
| Linky **I1** | 500 Ω, puis PC817 broche **1** |
| Linky **I2** | PC817 broche **2** |
| LED témoin | en parallèle sur broches 1–2, **sens inverse** : cathode côté broche 1, anode côté broche 2 |
| ESP32 **3V3** | 4,7 kΩ, puis PC817 broche **4** |
| PC817 broche **4** | ESP32 **GPIO16** (marqué D16 ou RX2) |
| PC817 broche **3** | ESP32 **GND** |

**Brochage du PC817 vu de dessus** : le point (ou l'encoche) marque la broche 1, en haut à gauche. Puis on tourne dans le **sens inverse des aiguilles d'une montre** :

```
     ┌───────┐
  1 ─┤●      ├─ 4      1 : anode LED      4 : collecteur
     │ PC817 │         2 : cathode LED    3 : émetteur
  2 ─┤       ├─ 3
     └───────┘
```

### Côté Linky

- Le bornier TIC (I1, I2, A) est derrière la trappe du bas du compteur, accessible sans toucher aux scellés. On n'utilise que **I1 et I2** ; la borne **A** (alimentation) n'est pas nécessaire.
- La TIC est un signal très basse tension, modulé à 50 kHz. La LED du PC817 ne conduit que dans un sens. La LED témoin tête-bêche conduit l'autre alternance : elle protège le PC817 et sert de voyant.
- Le compteur doit être en **mode historique** (le mode par défaut chez nous). En mode standard, la vitesse passe à 9600 bauds et les étiquettes changent : le firmware ne lira rien.

### Pourquoi ces valeurs

- **500 Ω** et pas 1 kΩ : avec 1 kΩ, le courant dans la LED du PC817 est trop faible, le transistor conduit mal et la ligne ne descend pas assez bas pour être lue comme un 0.
- **4,7 kΩ** vers **3,3 V** (jamais 5 V) : les entrées de l'ESP32 ne supportent pas 5 V.

## 3. Firmware de l'ESP32

Fichier : [`firmware/linky_ESP32_interface/linky_ESP32_interface.ino`](firmware/linky_ESP32_interface/linky_ESP32_interface.ino) (Arduino, C++).
Ce n'est **pas** un fichier ESPHome : ne pas y coller de YAML.

### Préparer l'IDE Arduino (2.x)

1. **Outils → Carte → Gestionnaire de cartes** : chercher « esp32 », installer **esp32 by Espressif Systems**.
2. Aucune bibliothèque à ajouter : `WiFi`, `WebServer`, `ESPmDNS`, `ArduinoOTA` et `Preferences` sont fournies avec la carte ESP32.
3. **Outils → Carte** : **ESP32 Dev Module**.
4. **Outils → Upload Speed** : **115200** (921600 échoue avec cette carte).
5. **Outils → Port** : `/dev/cu.usbserial-…` sur Mac (câble USB branché). Si aucun port n'apparaît, le câble est peut-être « charge seule », ou il manque le pilote du convertisseur USB (CP210x ou CH340, selon la carte).

### Renseigner le Wi-Fi et les prix

En haut du fichier, partie « A MODIFIER » :

```cpp
const char* WIFI_SSID = "TON_WIFI";
const char* WIFI_PASS = "TON_MOT_DE_PASSE";
const float PRIX_HP = 0.2142;        // €/kWh TTC heures pleines
const float PRIX_HC = 0.1589;        // €/kWh TTC heures creuses
const long  SEUIL_ATTENTION = 4500;  // VA : affichage orange au-dessus
const long  SEUIL_ALERTE    = 7000;  // VA : affichage rouge au-dessus
```

⚠ **Ne jamais committer le fichier avec vos vrais identifiants Wi-Fi.** Après le téléversement, remettez les valeurs d'exemple (ou `git restore firmware/linky_ESP32_interface/linky_ESP32_interface.ino`). Un fichier `secrets.h` (déjà ignoré par git) est prévu pour la suite.

### Téléverser

1. Brancher l'ESP32 en USB, cliquer sur **Téléverser**.
2. Si l'IDE reste bloqué sur « Connecting… », maintenir le bouton **BOOT** de la carte jusqu'au début de l'écriture.
3. Les fois suivantes, le téléversement peut se faire **par le Wi-Fi** : **Outils → Port** → port réseau « linky » (OTA).

### Ce que fait le firmware

- Lit la TIC sur GPIO16 : 1200 bauds, 7 bits, parité paire, 1 bit de stop (`SERIAL_7E1`), et vérifie la somme de contrôle de chaque ligne.
- Se connecte au Wi-Fi sous le nom `linky` (adresse `http://linky.local`), règle l'heure par NTP (fuseau de Paris).
- Sert :
  - `/` : page web complète, en deux onglets : **Général** (puissance, graphiques, conso et coût du jour, talon de nuit, 7 derniers jours, diagnostic) et **Circulaire** (horloge des dernières 24 h, une barre par quart d'heure) ;
  - `/json` : valeurs instantanées, lues toutes les 5 s par l'application du NAS ;
  - `/histo` : dernière heure (1 point / min) et dernières 24 h (1 point / 15 min, avec l'énergie HP / HC) ;
  - `/reglages` : paramètres du logement (bouton ⚙ de la page).
- Reconnaît l'option tarifaire du compteur (`OPTARIF`) : heures creuses (index `HCHC` / `HCHP`) ou Base (index `BASE`).
- Garde en mémoire permanente (conservés après une coupure) l'historique des 7 derniers jours et les paramètres : nom du logement, option tarifaire (selon le compteur, ou forcée), prix du kWh, abonnement, seuils. Les valeurs écrites dans le code (« A MODIFIER ») ne servent que de valeurs par défaut.

## 4. Mise en service et vérifications

1. **Moniteur série** (USB, **115200 bauds**) : au démarrage, l'adresse IP s'affiche, puis une ligne toutes les 10 s :
   `PAPP 2030 VA | IINST 8 A | PTEC HC.. | OK 310 | err 0 | octets 4791`
2. Bon fonctionnement :
   - la **LED témoin clignote** (la TIC émet en continu) ;
   - `octets` augmente d'environ 100 par seconde ;
   - `err` reste à **0** (sinon : faux contact, mauvaise résistance, ou compteur en mode standard).
3. Ouvrir `http://linky.local` (ou l'adresse IP) : la puissance doit bouger quand on allume un appareil.
4. **Réserver l'adresse IP** de l'ESP32 dans la box (bail DHCP fixe), puis la reporter dans le `.env` de l'application (`LINKY_URL`). Chez nous : `192.168.1.181`.
5. Installer l'application sur le NAS : voir [app/README.md](app/README.md).

### Pièges déjà rencontrés

- `octets` reste à 0 : rien n'arrive sur GPIO16. Vérifier la broche (D16 / RX2), le sens du PC817 (point = broche 1) et la résistance de 500 Ω.
- Beaucoup d'erreurs de somme de contrôle : faux contact (breadboard), ou résistance côté Linky trop forte.
- Mesurer une tension entre une broche côté Linky (1–2) et une broche côté ESP32 (3–4) n'a pas de sens : l'optocoupleur isole les deux côtés.
- Multimètre : tenir la pointe noire avec une pince crocodile. Une pointe qui glisse peut court-circuiter 5 V et détruire l'ESP32.
- La version ESP8266 (`firmware/archive/compteur_linky_8266`) ne compile pas pour un ESP32. `firmware/archive/linky_ESP32_diagnostic` sert à tester la lecture seule.
