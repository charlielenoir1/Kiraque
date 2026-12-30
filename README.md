# Mes abonnements

Application web qui simule le coût de vos abonnements par mois et par an.

**Version actuelle : simulation.** L'app s'ouvre avec des abonnements fictifs, sans import de fichier.

- Ajout, modification, suppression et résiliation, avec total recalculé aussitôt
- Glisser une ligne vers la gauche la supprime, avec possibilité d'annuler
- Deux parties, Perso et Famille, avec un total chacune et le cumul
- Crédits : date de fin, nombre d'échéances et montant restants
- Prochaines échéances, hausses de prix, classement par thème et demi-cercle des coûts
- Export et import d'une sauvegarde pour changer d'appareil ; sinon les données restent dans le navigateur

La lecture de relevés CSV/OFX (`parse.js`, `detect.js`) est écrite et testée, mais pas proposée dans l'interface.

## Lancer

```sh
npm start   # http://localhost:8000 (Python 3)
npm test    # Node 20 ou plus
```

Il n'y a ni dépendance ni étape de compilation. Pour y accéder depuis un téléphone, publiez le dépôt avec GitHub Pages (Settings → Pages → Deploy from a branch → `/ (root)`).

## Organisation

- `js/parse.js` : lecture des relevés
- `js/detect.js` : détection des paiements récurrents
- `js/catalog.js` : services reconnus et catégories, à compléter au besoin
- `js/model.js` : échéances, totaux, réimport, sauvegarde
- `js/example.js` : abonnements fictifs de départ
- `js/app.js` : interface
