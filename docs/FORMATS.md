# Formats de distribution · 1

## Signature

Un fichier `stable.json` contient une enveloppe `{format:1,keyId,payload,signature}`. `payload` est le JSON UTF-8 encodé en base64 et signé tel quel par Ed25519 ; `signature` est également en base64. `keyId` est le SHA-256 DER/SPKI de la clé publique. Une clé reçue du serveur ne devient jamais une clé de confiance.

Le contenu signé identifie le produit `le-dragon-google-hub`, la plateforme `win32-x64`, le canal, la séquence croissante, les dates d’émission/expiration, la version et les cibles. L’index expire sous 31 jours maximum et doit être renouvelé, même si aucun binaire ne change. Une cible conserve son URL, sa taille et son SHA-256. Un index frais peut réaffirmer une ancienne cible ou un rappel déjà signé.

`kind:index` contient jusqu’à une cible de chacun des types `resources`, `features` et `application`, une liste `pinnableVersions` et éventuellement une enveloppe `emergency`. Les cibles des autres catégories sont conservées lors d’une publication.

La séquence protège contre le rejeu du flux. La version du programme peut baisser dans un rappel authentifié : **le nouvel ordre de rappel possède une séquence supérieure**, il ne s’agit pas d’un ancien index rejoué.

## Paquet de contenu

`resources.dragonpack` est un JSON `{format:1,kind:"dragon-resources",files:[{path,data}]}`. Les données de fichiers sont en base64. Maximum : 200 fichiers, 32 Mio décodés et 64 Mio pour le paquet. Chaque fichier est limité à 2 Mio.

Chemins autorisés :

- `themes/IDENTIFIANT.dragon-theme.json`
- `catalogs/IDENTIFIANT.dragon-catalog.json`
- `layouts/IDENTIFIANT.dragon-layout.json`
- `assets/IDENTIFIANT.png` ou `.webp`

Les JSON sont validés par les modules `themes.cjs` et `content.cjs`. Aucune commande, aucun exécutable ni JavaScript ne peut être ajouté par cette catégorie. Un catalogue peut référencer les applications natives déjà autorisées par l’hôte ; il ne peut pas inventer un installateur ou une commande système.

## Paquet fonctionnel

`features.dragonpack` utilise `{format:1,kind:"dragon-features",files:[{path,data}]}`. Il contient une interface web compilée sous `ui/`, avec `ui/index.html`. Les extensions autorisées sont HTML, CSS, JS, JSON, PNG, WebP, SVG et WOFF2. Le paquet exige un `hostApi` compatible.

Il s’agit de **code de l’éditeur**, avec les pouvoirs de l’interface du Hub. Il doit donc être signé, testé et chargé seulement depuis le paquet vérifié. Il ne s’agit pas d’un thème fourni par un site web. Les pages distantes ne doivent jamais recevoir le pont de contrôle natif du dashboard.

## Application complète

`application.zip` contient la distribution Windows. Le Studio prépare l’archive depuis le dossier produit par la compilation et joint `verification.json`. Il vérifie que le rapport correspond au SHA-256 du ZIP avant signature. Le remplacement transactionnel du programme complet par le lanceur est une étape distincte à finaliser.

Exemple de recette locale libre :

```json
{
  "format": 1,
  "product": "le-dragon-google-hub",
  "builder": "commands",
  "steps": [{"id":"compile","argv":["dotnet","publish","-c","Release","-o","release/windows"]}],
  "bundleDirectory": "release/windows",
  "entryExecutable": "Le Dragon.exe"
}
```

Le parcours `npm-build` compile via `npm run build`, puis lance les vérifications du projet (`npm test` et `npm run release:verify`). Le parcours `commands` permet une autre architecture. Ces commandes concernent un dossier source local choisi et approuvé par l’opérateur, jamais des instructions d’une mise à jour téléchargée.
