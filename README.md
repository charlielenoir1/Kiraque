# Kiraque

Application web qui simule le coût de vos abonnements par mois et par an.

**Version actuelle : simulation.** L'app s'ouvre avec des abonnements fictifs, sans import de fichier.

- Bouton Par mois / Par an : total, thèmes, lignes et demi-cercle changent de période
- Ajout, modification, suppression et résiliation, avec total recalculé aussitôt
- Glisser une ligne vers la gauche la supprime, avec possibilité d'annuler
- Deux parties, Perso et Famille, avec un total chacune et le cumul
- Crédits : date de fin, nombre d'échéances et montant restants
- Prochaines échéances, hausses de prix, classement par thème et demi-cercle des coûts
- Export et import d'une sauvegarde pour changer d'appareil ; sinon les données restent dans le navigateur

La lecture de relevés CSV/OFX est écrite et testée, mais pas proposée dans l'interface.

## Lancer

```sh
npm start   # http://localhost:8000 (Python 3)
npm test    # Node 20 ou plus
```

Il n'y a ni dépendance ni étape de compilation. Pour y accéder depuis un téléphone, publiez le dépôt avec GitHub Pages (Settings → Pages → Deploy from a branch → `/ (root)`).

## Organisation

- `index.html`, `style.css` : page et apparence
- `app.js` : toute l'application, dans un seul fichier découpé en sections
- `sw.js`, `manifest.webmanifest`, `icons/` : installation et mode hors ligne
- `tests/` : tests automatiques, inutiles au fonctionnement
