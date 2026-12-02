# Mise en service de l'envoi vers le Drive

L'application photos.thebureau.paris fonctionne déjà en **mode démonstration** :
on peut tester tout le parcours, mais les photos ne sont pas envoyées.
Pour activer l'envoi réel vers le Drive, il faut faire **3 étapes, une seule fois** (environ 15 minutes),
depuis le compte de Thomas (thomas.bougeard@thebureau.paris), qui a accès au dossier
HOSPITALITY › ADMIN › Photos des bureaux.

---

## Étape 1 · Créer le script Google (Apps Script)

1. Ouvrir https://script.google.com et cliquer sur **Nouveau projet**.
2. Renommer le projet : **The Bureau · Photos des bureaux**.
3. Effacer le contenu du fichier `Code.gs`, puis y coller tout le contenu du fichier
   [`apps-script/Code.gs`](Code.gs) de ce dépôt. Enregistrer (Ctrl/Cmd + S).
4. Dans la barre du haut, choisir la fonction **installer** puis cliquer sur **Exécuter**.
   Google demande d'autoriser l'accès au Drive et aux Sheets : accepter.
   Le journal affiche « Index prêt » : un Google Sheet **Index photos des bureaux** vient
   d'être créé dans le dossier Photos des bureaux.

## Étape 2 · Créer l'identifiant de connexion Google (OAuth)

1. Ouvrir https://console.cloud.google.com, créer un projet **The Bureau Photos**
   (ou réutiliser un projet existant de l'organisation).
2. Menu **API et services › Écran de consentement OAuth** : type **Interne**,
   nom de l'application « Photos des bureaux », adresse de contact : la vôtre. Enregistrer.
3. Menu **API et services › Identifiants › Créer des identifiants › ID client OAuth** :
   - Type d'application : **Application Web**
   - Nom : Photos des bureaux
   - Origines JavaScript autorisées : `https://photos.thebureau.paris`
4. Créer, puis **copier l'ID client** (il se termine par `.apps.googleusercontent.com`).

## Étape 3 · Relier les deux et publier

1. Retour dans le projet Apps Script : **Paramètres du projet** (roue dentée) ›
   **Propriétés du script › Ajouter une propriété** :
   - Propriété : `CLIENT_ID`
   - Valeur : l'ID client copié à l'étape 2
2. Bouton **Déployer › Nouveau déploiement** › type **Application Web** :
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde**
     (la sécurité est assurée par le script : il n'accepte que les comptes @thebureau.paris
     connectés via l'application)
3. **Déployer**, puis **copier l'URL de l'application Web** (elle se termine par `/exec`).
4. Envoyer à Claude **l'URL `/exec`** et **l'ID client** : il les reporte dans `config.js`
   et l'application passe automatiquement du mode démonstration à l'envoi réel.

---

## Après la mise en service

- **Validation** : dans le Sheet « Index photos des bureaux », cocher la colonne **Validée**
  sur les photos à publier. Une nouvelle prise du même angle décoche la case automatiquement.
- **Rangement** : Photos des bureaux › TB IV › D104 › `D104_A1_allumee.jpg`,
  `D104_A1_eteinte.jpg`, `D104_A2_allumee.jpg`, `D104_A3_allumee.jpg`, `D104_libre_….jpg`.
  Refaire une photo remplace l'ancienne (l'ancienne part à la corbeille du Drive).
- **Modifier le script plus tard** : après chaque modification de `Code.gs`, faire
  **Déployer › Gérer les déploiements › Modifier › Nouvelle version** (l'URL ne change pas).
