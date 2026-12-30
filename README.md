# Mes abonnements

Application web qui retrouve vos abonnements dans vos relevés bancaires et calcule leur coût par mois et par an.

- Import CSV ou OFX, un ou plusieurs relevés à la fois
- Détection des paiements hebdomadaires, mensuels, trimestriels, semestriels et annuels, à valider avant enregistrement
- Prochaines échéances, hausses de prix, coût par catégorie, abonnements résiliés
- Ajout et modification à la main, sauvegarde et restauration
- Les relevés sont lus dans le navigateur et ne sont ni envoyés ni conservés ; seuls les abonnements validés sont enregistrés, sur l'appareil

Limites : pas de connexion directe à la banque, pas de PDF ni d'Excel, montants en euros uniquement.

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
- `js/app.js` : interface
