# Application Linky La Muse

Un seul conteneur Docker qui :

1. **collecte** : interroge l'ESP32 (`GET /json`) toutes les 5 s et enregistre chaque mesure brute ;
2. **stocke** dans une base SQLite (fichier `data/linky.db`) : les mesures brutes, plus une moyenne par minute conservée sans limite ;
3. **affiche** un tableau de bord web, utilisable sur ordinateur, tablette et téléphone.

Aucune modification du firmware de l'ESP32 n'est nécessaire.

## Le tableau de bord

- **En direct** : puissance apparente, courant, part de l'abonnement (9 kVA), période HP/HC, état du capteur.
- **Bilans** : aujourd'hui, hier et mois en cours, en kWh et en euros, avec une projection sur le mois.
- **Courbe de puissance** sur 1 h, 6 h, 24 h, 7 jours ou 30 jours, avec les minimums et maximums.
- **Consommation par jour** sur 30 jours et **par mois** sur 12 mois, séparées en HP et HC, avec un tableau des valeurs.
- **Profil horaire** : puissance moyenne pour chaque heure de la journée, pour repérer un appareil qui tourne en journée.
- **Talon de nuit** : puissance minimale entre 1 h et 5 h, jour par jour.
- **Diagnostic** : erreurs de lecture, nombre de mesures, taille de la base.
- **Apparence** : les 16 thèmes de runKLMrun, en bas de page. Le choix est mémorisé sur chaque appareil.

Les coûts sont calculés avec les prix du fichier `.env`, sans l'abonnement. Si les prix changent, les coûts des jours passés sont recalculés avec les nouveaux prix.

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

Le tableau de bord n'a pas de mot de passe : il est prévu pour le réseau local uniquement. **N'ouvrez pas le port 8095 sur Internet** dans la box. Pour un accès à distance, passez par un VPN (WireGuard, Tailscale…).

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
| `GET /api/direct` | dernière mesure, état du capteur, bilans du jour, de la veille et du mois |
| `GET /api/puissance?plage=1h\|6h\|24h\|7j\|30j` | courbe de puissance (moyenne, min, max) |
| `GET /api/jours?n=30` | consommation et talon de nuit par jour |
| `GET /api/mois?n=12` | consommation par mois |
| `GET /api/profil?jours=30` | puissance moyenne par heure de la journée |
| `GET /api/etat` | informations techniques (version, taille de la base…) |
| `GET /api/sante` | contrôle de bon fonctionnement (utilisé par Docker) |
