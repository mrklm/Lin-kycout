# Changelog

## [0.1.0] - 2026-12-11

### Ajouté
- Application Docker pour le NAS : collecte des mesures de l'ESP32 toutes les 5 s dans une base SQLite (mesures brutes et moyennes par minute).
- Tableau de bord web pour ordinateur et téléphone : puissance en direct, bilans du jour, de la veille et du mois avec projection, courbe de puissance de 1 h à 30 jours, consommation HP/HC par jour et par mois, profil horaire, talon de nuit, diagnostic.
- Sélecteur de 16 thèmes repris de runKLMrun ; les graphiques suivent le thème choisi.
- Tests automatiques des calculs et de la collecte.
