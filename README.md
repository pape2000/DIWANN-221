# DIWAAN 221 — site + gestionnaire connectés

- Site public : `https://www.diwaan221.store/` (rendu par `api/site.js` à partir de `templates/site.html` et des données à jour).
- Gestionnaire : `https://www.diwaan221.store/gestionnaire` (code d'accès vérifié côté serveur, session persistante, bouton Déconnexion).
- Données : Vercel Blob privé (`data/catalog.json`, images `media/`, commandes `orders/`, sessions `sessions/`).
  Chaque enregistrement crée une sauvegarde dans `data/history/`.
- Les modifications de contenu faites dans le gestionnaire sont publiées immédiatement : aucun fichier à importer/télécharger, aucun redéploiement.

Variables d'environnement (Vercel, jamais dans le dépôt) : `BLOB_READ_WRITE_TOKEN`, `ADMIN_ACCESS_CODE`, `SESSION_SECRET`.
Pour changer le code d'accès : modifier `ADMIN_ACCESS_CODE` dans Vercel puis redéployer.

`migration/seed.json` contient les données de l'ancien `index.html` ; elles sont reprises automatiquement à la première ouverture du gestionnaire.
