# Linky La Musse

Suivi de la consommation électrique en temps réel à partir de la prise TIC du compteur Linky.

- **Capteur** : ESP32 + optocoupleur PC817C sur les bornes I1/I2 du Linky (mode historique).
- **Affichage local** : page web servie par l'ESP32 (`http://linky.local`).
- **Application** : collecte et tableau de bord en TypeScript, dans un conteneur Docker sur le NAS. Voir [app/README.md](app/README.md).

Tout le contexte technique est dans [AGENTS.md](AGENTS.md).

## Démarrage rapide

1. Ouvrir `firmware/linky_ESP32_interface/linky_ESP32_interface.ino` dans l'IDE Arduino.
2. Renseigner le Wi-Fi dans la partie « A MODIFIER ».
3. Carte « ESP32 Dev Module », Upload Speed 115200, téléverser.
4. Ouvrir `http://linky.local` (ou l'adresse IP affichée dans le moniteur série).
5. Installer l'application sur le NAS : voir [app/README.md](app/README.md).
