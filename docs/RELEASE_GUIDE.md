# Guide de release · format 1

Ce document est la référence durable du Studio. Toute modification du format doit adapter les validateurs et leurs tests dans le même changement. L’architecture de l’application peut évoluer librement.

## Première distribution

1. Compiler le Studio et lancer `Le Dragon Studio.exe`.
2. Créer une clé de publication et une **clé distincte de rappel**. Les fichiers privés sont chiffrés par une phrase secrète, conservés hors du dépôt et sauvegardés par le propriétaire. Ils ne sont jamais envoyés à GitHub.
3. Exporter `update-trust.json`. Intégrer ses clés publiques, son API hôte et son adresse de flux dans la distribution initiale. Le dashboard ne doit jamais proposer de remplacer cette racine de confiance par une adresse quelconque.
4. Préparer un dossier source de confiance avec `dragon-release-project.json` pour une application complète. Le Studio exécute les commandes de compilation et les vérifications du projet, conserve les erreurs, inventorie les fichiers et produit un ZIP avec son rapport lié par SHA-256. Ne pas inclure de profil utilisateur dans le dossier de distribution.
5. Choisir un numéro de publication **1**, une version et des notes publiques. Signer le paquet. Aucun paquet déjà préparé n’est écrasé.
6. Contrôler les fichiers préparés. Se connecter à GitHub dans le Studio avec un jeton finement limité au dépôt et à Contents: read/write. Le jeton reste en mémoire pour la session.
7. Envoyer comme brouillon. Vérifier les fichiers et les notes, puis utiliser « Publier ». La signature autorise le contenu ; GitHub assure son transport.

Ne pas annoncer une première version installable avant un essai du paquet exact sur Windows, la vérification du lancement, de la session Google réelle et des parcours de mise à jour. Les tests automatiques ne garantissent pas l’acceptation du navigateur par Google.

## Releases suivantes

1. Synchroniser le dernier index signé. Le Studio refuse de préparer un numéro inférieur ou égal au précédent.
2. Choisir le type de livraison et préparer son dossier. Les paquets de contenu sont des instantanés cumulatifs de leurs catégories ; ne pas supprimer involontairement les thèmes ou services précédents.
3. Pour une application : compiler et vérifier le dossier source. Pour une interface fonctionnelle : fournir `ui/index.html` et les assets déjà compilés ; leurs tests de compatibilité avec l’hôte restent indispensables.
4. Vérifier, signer, envoyer en brouillon puis publier. Un nouveau tag `vVERSION-rNUMERO` désigne une nouvelle publication, même pour corriger une ancienne version.
5. L’index conserve les derniers paquets des autres catégories et leurs adresses de téléchargement immuables. Ne pas supprimer les anciennes releases utilisées par cet index ou par les secours.

Le rapport de compilation décrit la version concernée. Il n’impose ni la structure ni les fonctions d’une version antérieure. Si le code change après vérification, recommencer la compilation.

## Expérience utilisateur prévue

- Vérification au lancement, sans bloquer une version saine pendant une panne réseau.
- Mode proposé par défaut : télécharger et vérifier, puis proposer **Installer** ou **Plus tard**. Modes automatique et manuel disponibles.
- Paramètres : dernière vérification, état de connexion, vérification manuelle et installation des paquets déjà téléchargés.
- Les paquets fonctionnels s’activent au redémarrage ; aucun code d’interface n’est remplacé au milieu d’une session.
- `pinnableVersions` marque les versions stables pouvant être conservées.
- Un rappel d’urgence reçu et authentifié prime sur le report et sur ce statut.

## Rappel d’urgence

Synchroniser l’index actuel, sélectionner l’index signé d’une release de secours, donner les versions et/ou SHA-256 exacts à rappeler et expliquer le motif. Le Studio utilise **les deux clés** : rappel et publication. Une nouvelle séquence publie le rappel, même si le paquet de secours est plus ancien.

Le client conserve le rappel reçu. Il vérifie son secours avant de revenir dessus. En l’absence d’un secours autorisé, il refuse le paquet rappelé. Une application complète rappelée doit être bloquée par le lanceur jusqu’à son remplacement ; cette partie du lanceur reste à intégrer avant une mise en production.

Hors connexion, un nouveau rappel ne peut pas être découvert. Un rappel déjà reçu reste applicable sans réseau et ne disparaît pas à l’expiration des métadonnées de téléchargement.

## Hébergement et protection du dépôt

Le flux prévu est `https://github.com/thedragonship/le-dragon-google-hub/releases/latest/download/stable.json`. Il n’est utilisable qu’après publication de sa première release signée.

Activer les releases immuables et protéger la branche principale et les comptes de publication avant la production. Ces réglages nécessitent une configuration GitHub distincte ; ils ne sont pas prétendus actifs par ce guide. Les clés privées ne doivent pas être des secrets de CI ordinaires. Les tests CI ont uniquement besoin de lire le code, sans droit de publication.

Le client limite les vérifications, les fenêtres concurrentes et les tentatives après échec. Une protection réseau à l’échelle d’une population relève aussi de GitHub/CDN ou d’un futur hébergement avec cache et limitation côté serveur.
