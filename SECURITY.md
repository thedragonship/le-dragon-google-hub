# Sécurité de la distribution

La signature Ed25519, la racine publique embarquée, la vérification des tailles/SHA-256, les séquences croissantes et l’expiration des index sont implémentées dans le prototype. Le transport est HTTPS, avec des origines autorisées et un nombre de redirections limité. Le dashboard ne reçoit ni clé privée ni jeton de publication.

Les paquets de contenu ne peuvent pas ajouter du code. Les paquets fonctionnels sont du code signé par l’éditeur et restent soumis aux limites de l’API native de l’hôte. Un simple accès au dépôt ne permet pas de forger une signature. La compromission de la clé de publication reste un risque majeur ; sa conservation et celle de la clé de rappel distincte font partie de l’exploitation.

Le service de synchronisation limite les requêtes indépendamment du bouton : verrou interprocessus, intervalle minimal persistant, tentatives espacées après échec, plafonds de taille et délais réseau. Ces contrôles ne rendent pas impossible un déni de service depuis un programme modifié ou un ordinateur compromis. Le cache et les protections de l’hébergement complètent le dispositif.

Un rappel d’urgence est signé avec une clé distincte autorisée dès la distribution initiale. Il prime sur la conservation d’une version stable et les préférences ordinaires. Le client conserve les rappels reçus, autorise seulement un secours vérifié et bloque les données rappelées sans secours. Le mécanisme Windows de remplacement/blocage de l’exécutable complet reste à intégrer au lanceur et doit être testé avant production.

Ce protocole réduit plusieurs risques classiques des mises à jour, mais **n’est pas une implémentation complète de TUF et n’a pas fait l’objet d’un audit indépendant**. La rotation/révocation des clés racines, les signatures à seuil et les attestations de compilation ne sont pas encore implémentées. La protection contre un administrateur local capable de modifier l’installation n’est pas assurée par ces fichiers JavaScript.

Les clés privées, jetons et données utilisateurs ne doivent jamais être placés dans un rapport de problème public. Avant une ouverture de la distribution aux utilisateurs, établir un canal privé de signalement.
