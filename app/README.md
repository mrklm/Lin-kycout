# Application Lin-Kycout

Un seul conteneur Docker qui :

1. **collecte** : interroge l'ESP32 (`GET /json`) toutes les 5 s et enregistre chaque mesure brute. Après une interruption de plus de 90 s (Wi-Fi, NAS ou conteneur arrêté), il **rattrape** le trou avec l'historique gardé par l'ESP32 (`GET /histo`) : puissance minute par minute sur la dernière heure, quarts d'heure (énergie HP / HC) sur 24 h. L'énergie du trou est connue exactement grâce aux index du compteur, l'historique sert à la répartir dans le temps. Les mesures brutes, elles, ne se rattrapent pas : le journal des événements garde le trou. Rien n'est rattrapé si l'ESP32 a redémarré entre-temps (son historique est en mémoire vive) ;
2. **stocke** dans une base SQLite (fichier `data/linky.db`) : les mesures brutes, plus une moyenne par minute conservée sans limite ;
3. **affiche** un tableau de bord web, utilisable sur ordinateur, tablette et téléphone.

Aucune modification du firmware de l'ESP32 n'est nécessaire.

## Le tableau de bord

Les captures ci-dessous sont faites avec des données de démonstration.

![Vue circulaire en plein écran : les 24 dernières heures](public/captures/circulaire-plein-ecran.png)

En haut à droite :
- le badge du capteur (« En direct » quand l'ESP32 répond) ;
- le bouton **?**, qui ouvre l'aide : principe, notions d'électricité (W, Wh, VA, puissance souscrite, HP / HC…), couleurs, lecture de chaque graphique (les légendes y sont regroupées) ;
- la **roue crantée**, qui ouvre les réglages.

À côté du titre, l'indicateur **HP ● | ● HC** allume la période en cours. Survolez-le (ou touchez-le) pour voir les horaires des heures creuses, déduits des changements de période envoyés par le compteur (PTEC) sur les 14 derniers jours, à la minute près ; « … » signale une borne pas encore observée. Rien n'est écrit en dur : si Enedis change vos horaires, l'affichage suit. Juste à droite, une horloge façon afficheur sept segments donne l'heure, dans la couleur du thème.

Quatre affichages au choix (Réglages → Général → Affichage). Sur ordinateur, chacun tient sur un écran ; sur téléphone, la page défile. La case **Mode tablette** (Réglages → Général, au-dessus du thème) agrandit textes, boutons et menus d'environ 20 %, pour le doigt ; elle est décochée par défaut et mémorisée par chaque navigateur.

### Tableau de bord complet

![Tableau de bord complet](public/captures/complet.png)

- **Tuiles** : puissance en direct (part des 9 kVA), aujourd'hui, hier, mois en cours avec projection, talon de nuit.
- **Puissance apparente** sur 1 h, 6 h, 24 h, 7 jours ou 30 jours : la ligne est la moyenne, la zone pâle va du minimum au maximum ; les lignes horizontales sont les seuils d'attention et d'alerte.
- **Consommation** HP/HC **par jour** (30 jours), **par mois** (12 mois) ou **par heure** de la journée (moyenne sur 30 jours, pour repérer un appareil qui tourne en journée). Le bouton **kWh / €** change d'unité, **Tableau** affiche les valeurs.
- **Talon de nuit** : puissance minimale entre 1 h et 5 h, jour par jour.

### Vue circulaire

![Vue circulaire](public/captures/circulaire.png)

Une horloge des 24 dernières heures, minuit en haut. L'anneau extérieur montre l'énergie de chaque quart d'heure (HC à l'intérieur, HP à l'extérieur) ; l'anneau intérieur, la répartition HP/HC du jour. Le petit triangle **◂** en haut à droite de la carte affiche les tuiles du récapitulatif à côté de l'horloge (masquées par défaut, **▸** les masque).

Au centre, les boutons **◁ ▷** (ou un glissé du doigt) font défiler huit affichages : en ce moment (puissance, bilan du jour, HP / HC), aujourd'hui comparé à hier à la même heure, mois en cours avec projection, coût de la puissance actuelle, appareil en marche, pic du jour, talon de nuit (et son coût sur un an), prochain changement de période (contrat heures creuses seulement). Le dernier affichage choisi est retenu.

### Répartition par appareil

![Répartition par appareil](public/captures/repartition.png)

Des anneaux concentriques, comme un analyseur d'utilisation des disques :
- au centre, l'énergie de la période (1, 7 ou 30 jours) ;
- premier anneau : les catégories, plus les événements « non attribués » et le « talon et petits appareils » (le reste de la consommation mesurée) ;
- deuxième anneau : les appareils (ou les tranches de puissance des événements non attribués) ;
- troisième anneau : chaque utilisation (période d'un jour) ou chaque jour (7 ou 30 jours).

Cliquez sur une part (ou une ligne de la liste) pour la placer au centre et voir son détail ; cliquez au centre, ou sur le fil en haut de la liste, pour remonter. Les couleurs sont celles des appareils, et celle de la famille pour les catégories. L'énergie des appareils est estimée (puissance × durée) : c'est un ordre de grandeur.

### Journal des événements

![Journal des événements](public/captures/journal.png)

La frise a **une ligne par appareil** (du plus consommateur au moins) : chaque utilisation est une barre placée à son heure, de la longueur de sa durée, à la couleur de l'appareil. En bas, en italique, les événements pas encore attribués, rangés par tranche de puissance. On voit d'un coup d'œil qui a fonctionné, quand et combien de temps ; la puissance s'affiche au survol.

Chaque fois qu'un appareil s'allume puis s'éteint, la puissance totale fait une « marche ». Le journal les repère dans les mesures brutes (marche d'au moins 80 VA, confirmée sur deux mesures), associe allumage et extinction de même hauteur et regroupe les cycles d'un même appareil (thermostat, compresseur). Pour chaque événement : heure, puissance, durée de fonctionnement, nombre de cycles et énergie estimée. On peut changer de jour, filtrer par puissance et trier par énergie. Le bouton **Graphique ▴** réduit la frise pour laisser toute la place à la liste (choix mémorisé) ; **Graphique ▾** la fait revenir.

Le bouton **« C'est quoi ? »** (ou un clic sur le trait de la frise) attribue l'événement à un appareil : ceux de puissance proche sont proposés en premier, et on peut en créer un au passage. L'événement devient un exemple de plus pour cet appareil. Un événement attribué affiche le nom de l'appareil et sa couleur ; un clic permet de retirer l'attribution.

**Reconnaissance automatique** : chaque événement non attribué d'au moins 250 VA (en dessous, réfrigérateur, éclairage, box… se ressemblent trop) est comparé à toutes les utilisations déjà attribuées (puissance à 15 % près, durée, cycles répétés ou non). S'il ressemble nettement à celles d'un appareil, et à celles d'aucun autre, cet appareil est proposé : le nom s'affiche en italique suivi d'un « ? », la barre de la frise est pâle et bordée de tirets. Un clic permet de **confirmer** (l'événement devient un exemple de plus, la reconnaissance s'affine) ou de choisir le bon appareil. Les propositions comptent dans la répartition par appareil. Plus vous attribuez d'événements, plus la reconnaissance est fiable.

Limites : une impulsion de moins de 10 s est ignorée ; deux appareils qui démarrent en même temps donnent une seule marche ; la puissance est apparente (VA).

### Réglages

![Réglages, onglet Appareils](public/captures/appareils.png)

- **Général** : affichage, thème (les 16 thèmes de runKLMrun, mémorisés sur chaque appareil), prix utilisés, diagnostic.
- **Appareils** : fiche de chaque appareil (nom, catégorie, puissance de plaque facultative, couleur) et **mode apprentissage**. Choisissez l'appareil, cliquez sur « Commencer », attendez que la puissance soit stable, allumez l'appareil au moins 20 s, éteignez-le, puis « Terminer » : la marche détectée devient un exemple (signature) de l'appareil. Plusieurs exemples affinent sa puissance et sa durée typiques (médianes).
  Couleur : celle du thème, l'une des 36 du nuancier (12 familles × 3 clartés) ou n'importe quelle autre (« Autre couleur… »). Un nouvel appareil reçoit d'office une nuance de la famille de sa catégorie : bleu pour l'eau chaude, rouge pour la cuisine, orange pour le chauffage, cyan pour le froid, violet pour le lavage, indigo pour le multimédia, jaune pour l'éclairage, vert pour « autre » (tableau `FAMILLE_CATEGORIE` dans `src/commun/api.ts`).
- **Logement** : **nom** du logement (affiché à côté de « Lin-Kycout »), **prix** du contrat (HP, HC, abonnement mensuel) et **seuils** de puissance (attention, alerte). Ce profil est enregistré dans la base de données du NAS : il ne figure ni dans le code ni dans le dépôt. Tant que rien n'y est enregistré, les valeurs du fichier `.env` s'appliquent ; le bouton « Valeurs par défaut » y revient.

### Aide

![Aide](public/captures/aide.png)

### Sur téléphone

<img src="public/captures/telephone.png" alt="Tableau de bord sur téléphone" width="300">

### Coûts

Les coûts sont calculés avec les prix de l'onglet **Logement** (à défaut, ceux du fichier `.env`). Si l'abonnement est renseigné, chaque jour reçoit sa part d'abonnement (mensuel × 12 / 365) : tuiles, projection, graphique et tableau donnent alors le coût réel (le détail énergie / abonnement apparaît en infobulle et dans le tableau). En euros, les colonnes empilent HC, HP, puis l'abonnement en gris. Si les prix changent, les coûts des jours passés sont recalculés avec les nouveaux prix.

## Installation sur le NAS (OpenMediaVault)

### 1. Docker

Docker doit être installé sur le NAS. Avec OMV, le plus simple est le greffon **Compose** :
*Système → omv-extras*, activer le dépôt Docker, puis *Système → Greffons*, installer **openmediavault-compose**.
Si `docker compose version` répond déjà en SSH, passez cette étape.

### 2. Récupérer le projet

Connectez-vous en SSH au NAS, puis placez-vous dans un dossier partagé, par exemple celui qui contient vos autres conteneurs :

```bash
ssh root@ADRESSE-DU-NAS
cd /srv/dev-disk-by-uuid-XXXX/docker          # à adapter : votre dossier partagé
git clone https://github.com/mrklm/Lin-kycout.git
cd Lin-kycout/app
```

Si le dépôt est privé, `git clone` demande une authentification. Le plus simple est alors de créer une clé SSH sur le NAS (`ssh-keygen -t ed25519`), de l'ajouter dans GitHub (*Settings → SSH and GPG keys*) et de cloner avec `git clone git@github.com:mrklm/Lin-kycout.git`.

### 3. Réglages

```bash
cp .env.example .env
nano .env        # adresse de l'ESP32, prix, seuils… (Ctrl+O pour enregistrer, Ctrl+X pour quitter)
```

Vérifiez que le NAS joint bien l'ESP32 :

```bash
curl http://192.168.1.181/json
```

Si l'adresse IP de l'ESP32 change, la collecte s'arrête. Le mieux est de lui réserver une adresse fixe dans la box (bail DHCP statique).

### 4. Démarrage

```bash
docker compose up -d --build
docker compose logs -f        # suivre le démarrage (Ctrl+C pour quitter les journaux)
```

Ouvrez ensuite **http://ADRESSE-DU-NAS:8095** depuis n'importe quel appareil de la maison.

**Sur téléphone** : ouvrez la page, puis *Partager → Sur l'écran d'accueil* (iPhone) ou *⋮ → Ajouter à l'écran d'accueil* (Android). Le tableau de bord s'ouvre alors comme une application.

### Mise à jour

```bash
cd /srv/dev-disk-by-uuid-XXXX/docker/Lin-kycout/app
git pull
docker compose up -d --build
```

Les données (`data/`) sont conservées.

### Sauvegarde

Toutes les données sont dans `app/data/linky.db` (plus les fichiers `-wal` et `-shm` pendant le fonctionnement). Pour une copie propre :

```bash
docker compose stop && cp data/linky.db /chemin/de/sauvegarde/ && docker compose start
```

### Volume des données

Avec une mesure toutes les 5 s, comptez environ **1 Mo par jour** (≈ 350 Mo par an) pour les mesures brutes. Pour limiter la place, indiquez `RETENTION_BRUT_JOURS=90` dans `.env` : les mesures brutes plus anciennes sont supprimées, mais les moyennes par minute (≈ 30 Mo par an) et tous les bilans restent disponibles.

## Sécurité

Le tableau de bord n'a pas de mot de passe : il est prévu pour le réseau local uniquement. Toute personne du réseau local peut donc aussi créer ou supprimer des appareils. Les requêtes d'écriture exigent du JSON, ce qui empêche un autre site web ouvert dans votre navigateur de les envoyer à votre place. **N'ouvrez pas le port 8095 sur Internet** dans la box. Pour un accès à distance, passez par un VPN (WireGuard, Tailscale…).

## Développement (sur l'ordinateur)

Node.js 22.18 ou plus récent est nécessaire.

```bash
cd app
npm install
npm run dev       # compile la page puis lance le serveur sur http://localhost:8080
npm test          # tests automatiques
npm run check     # vérification des types TypeScript
```

| Dossier | Contenu |
|---|---|
| `src/server/` | serveur : collecte, base SQLite, calculs, API. Exécuté directement par Node, sans compilation |
| `src/web/` | tableau de bord (navigateur), compilé dans `public/js/` |
| `src/commun/` | types partagés entre le serveur et le tableau de bord |
| `public/` | page HTML, styles, icône |
| `test/` | tests (`node --test`) |

### API

| Adresse | Contenu |
|---|---|
| `GET /api/direct` | dernière mesure, état du capteur, bilans du jour, de la veille (entière et jusqu'à la même heure) et du mois, pic du jour, dernier talon de nuit |
| `GET /api/puissance?plage=1h\|6h\|24h\|7j\|30j` | courbe de puissance (moyenne, min, max) |
| `GET /api/jours?n=30` | consommation et talon de nuit par jour |
| `GET /api/mois?n=12` | consommation par mois |
| `GET /api/evenements?jour=AAAA-MM-JJ` | journal des événements d'une journée |
| `GET /api/energie` | énergie HP/HC par quart d'heure sur 24 h (vue circulaire) |
| `GET /api/profil?jours=30` | puissance moyenne par heure de la journée |
| `GET /api/logement` · `PUT` · `DELETE` | profil du logement (nom, prix, seuils) : lire, enregistrer, revenir aux valeurs du `.env` |
| `GET /api/repartition?jour=AAAA-MM-JJ&jours=7` | répartition par catégorie, appareil et utilisation (ou jour) sur les `jours` jours se terminant à `jour` (1 à 31) |
| `GET /api/appareils` | appareils et leurs signatures |
| `POST /api/appareils` | créer un appareil (`{ nom, categorie, plaque, couleur }`, couleur `#RRVVBB` ou `null`) |
| `PUT /api/appareils/:id` · `DELETE /api/appareils/:id` | modifier ou supprimer un appareil (et ses signatures) |
| `POST /api/appareils/:id/signatures` | ajouter un exemple (événement détecté) |
| `DELETE /api/signatures/:id` | supprimer un exemple |
| `GET /api/apprentissage?de=ms` | marches apparues depuis `de` (mode apprentissage) |
| `GET /api/plages` | horaires des heures creuses déduits des changements de période (14 derniers jours) |
| `GET /api/etat` | informations techniques (version, taille de la base…) |
| `GET /api/sante` | contrôle de bon fonctionnement (utilisé par Docker) |
