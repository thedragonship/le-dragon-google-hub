# Thèmes et interface mutable

Le format est piloté par des données versionnées. Sa référence exécutable est `dragon/distribution/themes.cjs` et `content.cjs`. Le Studio valide avant export.

| Variable | Usage |
|---|---|
| background | Fond du dashboard et de ses onglets internes |
| surface | Cartes de services et panneaux |
| raised | Élément sélectionné ou surélevé |
| text / muted | Texte principal / secondaire |
| border | Séparateurs et bordures |
| accent | Commandes et sélection |
| success / warning / danger | États fonctionnels |
| fontSize / controlHeight | Lisibilité et taille des commandes |
| tabHeight / siteIconSize | Onglets et identification des sites |
| radius | Arrondi des composants |

Les couleurs sont des valeurs hexadécimales. Les dimensions ont des bornes de lisibilité, et les contrastes sont contrôlés. Le thème s’applique au Hub, jamais par injection dans les services Google.

Un outil ou un prompt peut produire un JSON au même format que l’exemple conservé dans `examples/resources/themes/`. Le Studio importe ce JSON, affiche un aperçu, puis l’exporte après validation. Aucun fournisseur IA n’est requis par le format.

Le catalogue décrit nom, URL HTTPS, catégorie, description, couleur, nécessité d’une session et éventuellement un identifiant natif connu. Les dispositions assemblent les blocs `prompt`, `apps`, `workspaces` et `text`. Une nouvelle génération de composants peut être livrée par un paquet fonctionnel ou une nouvelle application ; le format ne doit pas empêcher une refonte.
