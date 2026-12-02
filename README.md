# photos.thebureau.paris

Application web (pour téléphone) qui permet aux concierges de The Bureau de photographier
les bureaux vides, angle par angle, et d'envoyer les photos dans le Drive de l'équipe
(HOSPITALITY › ADMIN › Photos des bureaux).

| Angle | Prise | Lumière | Statut |
|---|---|---|---|
| A1 | Depuis la porte | allumée + éteinte | requis |
| A2 | Contrechamp | allumée + éteinte | requis |
| A3 | Vue fenêtre | allumée + éteinte | requis |
| Libre | Détail, rangement, vue… (plusieurs possibles) | au choix | option |

- **Liste des bureaux** : lue en direct depuis `https://teamlounge.thebureau.paris/data.json`.
- **Connexion** : compte Google @thebureau.paris (Google Identity Services).
- **Envoi** : photo compressée sur le téléphone (2 000 px max, JPEG), puis transmise au script
  Apps Script (`apps-script/Code.gs`) qui la range dans le Drive et met à jour l'index (Google Sheet).
- **Validation** (ordinateur, onglet « Validation », réservé aux administrateurs — propriété `ADMINS` du script,
  par défaut thomas.bougeard@thebureau.paris) : valider / refuser avec motif / photo principale, affichage en grand (← →, V, R).
  Une photo refusée réapparaît « à reprendre » dans l'application des concierges.
- **Envoi depuis l'ordinateur** (onglet « Envoyer des photos », toute l'équipe) : glisser-déposer, angle proposé automatiquement.

Sans `config.js` complété, l'application tourne en **mode démonstration** (rien n'est envoyé).
Mise en service : [`apps-script/INSTALLATION.md`](apps-script/INSTALLATION.md).

Fichiers : `index.html` (écrans + styles), `app.js` (logique), `config.js` (URL du script et ID client),
`sw.js` + `manifest.webmanifest` (ajout à l'écran d'accueil), `CNAME` (photos.thebureau.paris).
