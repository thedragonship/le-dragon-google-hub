# Le Dragon Google Hub Browser · Distribution

Dépôt public du Studio, des formats de paquets et du circuit de distribution du Dragon Hub. Il conserve le guide de la première release et des suivantes.

**État : développement. Aucune version de production signée n’est publiée à ce stade.** Le moteur de mise à jour et le Studio sont des prototypes testés ; le remplacement automatique d’une application Windows complète et leur intégration finale au navigateur restent à finaliser. Ce dépôt ne constitue pas une certification de sécurité.

## Les trois types de livraison

| Type | Contenu | Redistribution de Chromium |
|---|---|---|
| Contenu | Thèmes, catalogue des services, textes et disposition du dashboard | Non |
| Fonctionnalités | Interface web compilée, compatible avec l’API de l’hôte | Non |
| Application | Distribution Windows complète, code natif ou moteur | Oui si nécessaire |

Le Studio peut compiler un dossier de projet local, recueillir les erreurs, préparer et signer une publication, l’envoyer comme brouillon GitHub, puis la publier. Il ne fige pas l’architecture des futures versions.

GitHub Releases héberge les paquets et le fichier `stable.json`. Ce dernier est un **index signé cumulatif** : un utilisateur qui manque plusieurs releases retrouve les derniers paquets de chaque catégorie.

## Guides conservés dans le dépôt

- [Première release et suivantes](docs/RELEASE_GUIDE.md)
- [Formats et compatibilité](docs/FORMATS.md)
- [Créer des thèmes et du contenu](docs/THEMES.md)
- [Sécurité, rappel et limitations](SECURITY.md)
- [Préparation de la première version](releases/next/plan.json)

Tests sans dépendances npm : `node --test dragon/tests/*.test.cjs` avec Node 24 ou ultérieur.

Les clés privées, phrases secrètes, jetons GitHub, profils Google et paquets de travail privés n’ont pas leur place dans ce dépôt. Seules les clés publiques sont intégrées à la distribution destinée aux utilisateurs.
