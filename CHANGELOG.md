# Changelog

## [Non publié]

## [1.2.10] - 2026-12-30

### Modifié
- Nouvelle icône Lin-Kycout.

### Ajouté
- Icône avec titre : `docs/lin-kycout-titre.png`.
- Document `docs/Lin-Kycout.odt` : fonctionnement du programme, matériel, câblage, installation, utilisation, entretien et dépannage.

## [1.2.9] - 2026-12-18

### Ajouté
- Journal : bouton « Graphique » qui réduit la frise pour mieux lire la liste des événements (choix mémorisé dans le navigateur).

## [1.2.8] - 2026-12-18

### Modifié
- Réglages → Affichage : quatre vignettes à icône en 2 × 2 (Tableau de bord, Journal, Vue circulaire, Répartition) au lieu de la liste de boutons radio.

## [1.2.7] - 2026-12-18

### Modifié
- Libellé de la case raccourci en « Mode tablette ».

## [1.2.6] - 2026-12-18

### Ajouté
- Réglages → Général : case « Mode tablette » (décochée par défaut, mémorisée dans le navigateur) pour des boutons, menus et textes plus grands, faciles à toucher au doigt. Elle remplace l'agrandissement automatique des écrans tactiles.

## [1.2.5] - 2026-12-17

### Corrigé
- Journal : plus d'appareil fantôme « en cours » pendant des heures (ex. 3 743 VA, plus d'énergie que toute la journée). Deux appareils allumés dans les mêmes 5 s puis éteints séparément sont maintenant séparés, et les appareils en cours ne peuvent plus dépasser la puissance mesurée.

## [1.2.4] - 2026-12-17

### Modifié
- Voyant HP / HC : halo fixe au lieu d'une pulsation infinie, qui redessinait la page en continu et vidait la batterie des tablettes.

## [1.2.3] - 2026-12-17

### Modifié
- Nouvelle version de l'icône Lin-Kycout (titre, onglet, écran d'accueil).

## [1.2.2] - 2026-12-17

### Modifié
- L'icône Lin-Kycout remplace l'ancienne icône d'onglet et d'écran d'accueil (manifeste, iPhone).

## [1.2.1] - 2026-12-17

### Ajouté
- Icône Lin-Kycout (`app/public/lin-kycout.png`) à gauche du titre, dans la barre du haut.

## [1.2.0] - 2026-12-17

### Ajouté
- Horloge sept segments dans la barre du haut, à droite de l'indicateur HP / HC, dans la couleur du thème.

## [1.1.0] - 2026-12-15

### Ajouté
- Rattrapage automatique des trous de collecte : quand l'ESP32 répond à nouveau après plus de 90 s (Wi-Fi coupé, NAS ou conteneur arrêté), les minutes manquantes sont reconstituées avec son historique (`/histo` : dernière heure minute par minute, quarts d'heure HP / HC sur 24 h). L'énergie du trou reste celle des index du compteur. Les mesures brutes ne sont pas recréées : le journal des événements garde le trou. Dernier rattrapage affiché dans le diagnostic.

## [1.0.2] - 2026-12-15

### Modifié
- Vue circulaire, premier affichage : titres « En ce moment » et « Aujourd'hui » agrandis d'un tiers.

## [1.0.1] - 2026-12-15

### Modifié
- Vue circulaire, premier affichage : unité « VA » deux fois plus grande, bloc « Aujourd'hui » remonté ; boutons ◁ ▷ à 30 % d'opacité.

## [1.0.0] - 2026-12-14

Première version en service.

### Ajouté
- Vue circulaire : boutons ◁ ▷ au centre (ou glissé du doigt) pour changer d'affichage : en ce moment, aujourd'hui comparé à hier à la même heure, mois en cours, coût de la puissance actuelle, appareil en marche, pic du jour, talon de nuit et son coût annuel, prochain changement de période (heures creuses). Le choix est retenu.
- Vue circulaire : détail HP / HC du jour sous le bilan, dans les couleurs des séries.
- `/api/direct` : consommation d'hier jusqu'à la même heure, pic du jour, dernier talon de nuit.

### Modifié
- Vue circulaire : libellés « VA en ce moment » et « Aujourd'hui » placés au-dessus des valeurs ; récapitulatif latéral masqué par défaut (◂ l'affiche).

## [0.21.0] - 2026-12-14

### Ajouté
- Reconnaissance automatique des appareils : un événement non attribué d'au moins 250 VA qui ressemble nettement aux utilisations déjà attribuées d'un appareil (puissance à 15 % près, durée, cycles) lui est proposé, sauf si un autre appareil lui ressemble autant. Proposition « à confirmer » : nom en italique suivi d'un « ? » dans le journal, barre pâle bordée de tirets sur la frise ; un clic la confirme ou la corrige. Comptée dans la répartition.

## [0.20.0] - 2026-12-14

### Ajouté
- Firmware : option Base gérée. L'index `BASE` est rangé dans `hchp` (`hchc` à 0) ; l'option tarifaire (`OPTARIF`) est lue et exposée dans `/json`, avec `heures_creuses`, `nom`, `abonnement` et `version`.
- Firmware : page web en deux onglets, « Général » et « Circulaire » (horloge des dernières 24 h, une barre par quart d'heure, énergie HP / HC).
- Firmware : bouton ⚙ Paramètres (nom du logement, option tarifaire, prix du kWh, abonnement, seuils), enregistrés dans la mémoire permanente de l'ESP32 (`GET` / `POST /reglages`). L'ESP32 peut ainsi servir seul, sans NAS.
- Firmware : quarts d'heure calés sur l'horloge, avec leur énergie HP / HC (`/histo` : `q` et `en_cours`).
- Application : la collecte accepte l'option Base (période `TH..` comptée en heures pleines). Si le compteur annonce `OPTARIF = BASE` et que le profil du logement n'a pas été enregistré, l'option heures creuses est décochée d'elle-même. Option tarifaire du compteur affichée dans le diagnostic.

### Modifié
- Firmware : les prix et seuils écrits dans le code ne sont plus que des valeurs par défaut.

## [0.19.0] - 2026-12-14

### Ajouté
- Réglages → Logement : case « Option heures creuses ». Décochée : un seul prix du kWh, plus d'indicateur HP / HC dans l'en-tête ni de détail HP / HC dans les tuiles. Les profils déjà enregistrés gardent l'option heures creuses.

## [0.18.0] - 2026-12-14

### Ajouté
- En-tête : numéro de version entre le titre et le nom du logement, en transparence à 60 %.

## [0.17.0] - 2026-12-13

### Ajouté
- Tablette (écran tactile d'au moins 600 px) : textes, boutons, champs et zones à toucher environ 20 % plus grands, graduations et couloirs du journal compris. L'ordinateur et le téléphone ne changent pas.

## [0.16.0] - 2026-12-13

### Ajouté
- Aide : section « Notions d'électricité » (W, Wh, VA, V, A, puissance souscrite, HP / HC, abonnement, index, talon, marche, TIC), expliquées simplement.

### Documentation
- AGENTS.md : horaires HC (0 h 50 – 7 h 20 et 14 h 20 – 15 h 50) confirmés par le compteur le 12/12/2026.

## [0.15.0] - 2026-12-12

### Modifié
- Journal : frise en couloirs, une ligne par appareil (du plus consommateur au moins) puis les non attribués par tranche de puissance ; chaque utilisation est une barre de la longueur de sa durée. La frise prend la hauteur nécessaire (jusqu'à 60 % de la carte, puis défile).
- Capture du journal mise à jour.

### Documentation
- README : capture de la vue circulaire en plein écran en première image.

## [0.14.0] - 2026-12-12

### Ajouté
- Captures d'écran (données de démonstration) dans l'aide et les README : tableau de bord complet, vue circulaire, répartition, journal, réglages, aide, téléphone.

### Modifié
- Aide complétée : bouton kWh / €, liste cliquable de la répartition, limites de détection, apprentissage et couleurs par catégorie, valeurs par défaut du Logement.
- README de l'application réorganisé : une partie par affichage, réglages, aide, coûts.

## [0.13.0] - 2026-12-12

### Modifié
- Répartition par appareil : titre, période et liste sur le côté ; le graphique occupe toute la hauteur de la carte.

### Ajouté
- Vue circulaire : bouton ▸ / ◂ pour masquer ou afficher le récapitulatif (tuiles) ; le choix est mémorisé.

## [0.12.0] - 2026-12-12

### Ajouté
- Bouton « ? » à côté de la roue crantée : aide concise (principe, couleurs, en-tête et tuiles, chaque affichage, réglages).

### Modifié
- Légendes et sous-titres des graphiques déplacés dans l'aide, pour alléger les cartes (le résumé chiffré du journal reste affiché).

## [0.11.0] - 2026-12-12

### Ajouté
- Quatrième affichage « Répartition par appareil » : anneaux concentriques (catégories, appareils, puis utilisations ou jours), avec les événements non attribués par tranche de puissance et le reste de la consommation mesurée (talon et petits appareils). Clic sur une part pour la détailler, au centre pour remonter ; liste des parts avec énergie et pourcentage ; période de 1, 7 ou 30 jours.
- API : `GET /api/repartition?jour=AAAA-MM-JJ&jours=1..31`.

### Corrigé
- Les pastilles des légendes HP / HC avaient pris la forme ronde des pastilles d'appareil (depuis la 0.8.0).

## [0.10.0] - 2026-12-12

### Ajouté
- Profil du logement (Réglages → Logement) : nom affiché dans l'en-tête et l'onglet du navigateur, prix HP / HC, abonnement mensuel et seuils de puissance, enregistrés dans la base ; les valeurs du `.env` servent par défaut.

### Modifié
- Application renommée Lin-Kycout (pages, manifeste, paquet, image Docker `lin-kycout`).

## [0.9.0] - 2026-12-12

### Ajouté
- Nuancier de 36 couleurs pour les appareils : 12 familles (rouge, orange, jaune, anis, vert, turquoise, cyan, bleu, indigo, violet, magenta, rose) × 3 clartés, plus « Thème » et « Autre couleur… ».
- Couleur proposée selon la catégorie : bleu pour l'eau chaude, rouge pour la cuisine, orange pour le chauffage, cyan pour le froid, violet pour le lavage, indigo pour le multimédia, jaune pour l'éclairage, vert pour « autre » ; elle suit la catégorie choisie dans la fiche tant qu'on ne la modifie pas.

### Modifié
- Les appareils colorés avec l'ancienne palette (0.8.x) reçoivent la couleur de la famille de leur catégorie ; une couleur choisie à la main est conservée.

## [0.8.1] - 2026-12-12

### Corrigé
- Les appareils créés avant la 0.8.0 reçoivent une couleur de la palette (une seule fois), pour que les pastilles apparaissent.

## [0.8.0] - 2026-12-12

### Ajouté
- Couleur par appareil : choix dans la fiche (couleur du thème, palette de 12 ou couleur libre) ; pastille devant le nom dans la liste, le journal et la fenêtre « C'est quoi ? », trait coloré sur la frise.
- Un nouvel appareil reçoit une couleur de la palette encore libre (y compris s'il est créé depuis le journal).
- Base : colonne `couleur` ajoutée automatiquement aux bases existantes.

### Documentation
- README : montage électronique (matériel, câblage du PC817C, brochage), firmware ESP32 (IDE, Wi-Fi, téléversement, OTA) et vérifications de mise en service.

## [0.7.0] - 2026-12-11

### Ajouté
- Horaires des heures creuses : déduits des changements de période (PTEC) des 14 derniers jours et affichés au survol (ou au toucher) de l'indicateur HP ● | ● HC.

## [0.6.0] - 2026-12-11

### Ajouté
- Abonnement : réglage `ABONNEMENT_MENSUEL` (19,88 €/mois par défaut) ; chaque jour reçoit sa part (mensuel × 12 / 365), comprise dans les coûts des tuiles, la projection du mois, le graphique et le tableau (détail énergie / abonnement).
- Carte Consommation : bouton kWh / € (colonnes HC, HP et abonnement en euros).

## [0.5.0] - 2026-12-11

### Ajouté
- Journal : colonne « Appareil » et fenêtre « C'est quoi ? » pour attribuer un événement à un appareil (existant ou créé au passage), ou retirer l'attribution ; clic possible sur la frise.
- Les événements qui correspondent à une signature enregistrée affichent le nom de l'appareil.

### Corrigé
- L'attribut `hidden` est toujours respecté, même sur les éléments mis en forme.

## [0.4.0] - 2026-12-11

### Ajouté
- Onglet « Appareils » dans les réglages : fiches des appareils (nom, catégorie, puissance de plaque) et mode apprentissage (allumer puis éteindre l'appareil ; la marche détectée est enregistrée comme signature).
- API des appareils et des signatures (tables `appareils` et `signatures` dans la base).

## [0.3.1] - 2026-12-11

### Modifié
- Couleurs HP / HC mieux distinctes : HC prend une teinte opposée à celle du thème (calculée pour chacun des 16 thèmes, lisible sur le fond et pour les daltoniens) au lieu d'une version pâle de la même teinte.

### Corrigé
- Vue circulaire : l'anneau du jour s'affichait en deux disques superposés quand toute la consommation était en HC (ou en HP).

## [0.3.0] - 2026-12-11

### Ajouté
- Journal des événements (Réglages → Affichage) : repère dans les mesures brutes chaque appareil qui s'allume et s'éteint (marche d'au moins 80 VA confirmée sur 10 s), regroupe les cycles d'un même appareil, estime l'énergie ; frise de la journée, liste triable, filtre par puissance, navigation jour par jour, part de la consommation repérée.

## [0.2.1] - 2026-12-11

### Ajouté
- Indicateur « HP ● | ● HC » à droite du titre : la LED verte de la période en cours est allumée (remplace le badge de période).

## [0.2.0] - 2026-12-11

### Ajouté
- Vue circulaire : horloge des 24 dernières heures (énergie par quart d'heure en HP/HC, répartition du jour, puissance en direct).
- Bouton roue crantée : choix de l'affichage, thème, informations sur les prix et diagnostic.
- Carte « Consommation » unique, avec une liste déroulante : par jour, par mois ou par heure.
- Bouton « Tableau » pour afficher les valeurs à la place du graphique.

### Modifié
- Nom de l'application corrigé.
- Le tableau de bord complet tient sur une seule page d'ordinateur ; les graphiques s'adaptent à la taille de l'écran.
- Port par défaut sur le NAS : 8095 (8080 est utilisé par ntfy).

### Corrigé
- Regroupement des mesures par intervalle : les courbes sur 6 h à 30 jours affichaient des points par minute au lieu de 5 min, 30 min ou 2 h.
- Talon de nuit absent quand l'ESP32 est interrogé moins souvent que toutes les 20 s.

## [0.1.0] - 2026-12-11

### Ajouté
- Application Docker pour le NAS : collecte des mesures de l'ESP32 toutes les 5 s dans une base SQLite (mesures brutes et moyennes par minute).
- Tableau de bord web pour ordinateur et téléphone : puissance en direct, bilans du jour, de la veille et du mois avec projection, courbe de puissance de 1 h à 30 jours, consommation HP/HC par jour et par mois, profil horaire, talon de nuit, diagnostic.
- Sélecteur de 16 thèmes repris de runKLMrun ; les graphiques suivent le thème choisi.
- Tests automatiques des calculs et de la collecte.
