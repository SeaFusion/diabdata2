# diabdata2

Les boutons « Enregistrer » des deux premières étapes ouvrent le récapitulatif.
L'enregistrement définitif se fait après vérification à l'étape 5. Il inclut
toutes les informations saisies, même celles des étapes intermédiaires.
Les étapes et la gestion des aliments restent accessibles sans date ni glycémie.
La date, préremplie, et une glycémie valide sont obligatoires pour l'enregistrement
définitif : si elles sont absentes ou invalides, le formulaire revient à l'étape 1.
À l'étape 5, « Nouvelle saisie » réinitialise le formulaire après confirmation.
Les confirmations et messages s'affichent dans une fenêtre intégrée à
l'application ; les actions de suppression ou d'abandon demandent confirmation.

## Composition rapide des repas

Dans « Repas & insuline rapide », choisissez un repas type calculé ou un repas préparé avec
dose à estimer pour afficher son détail et ajuster le bolus / malus. Un choix
remplace le repas en cours après confirmation. « Modifier ce repas » ouvre
directement « Manuel » avec la saisie en cours, sans modifier le repas enregistré.
Pour un repas, les boutons + et − ajustent le bolus / malus par pas de 1 U.
Un malus est possible tant que le total d’insuline reste positif ou nul.
Si une modification des doses rend le total négatif, corrigez-le avant de
continuer ou d’enregistrer. Les anciennes corrections décimales sont conservées.
Le choix « Bolus seul (Hyper) » ouvre un compteur initialisé à 0 U, ajustable
uniquement avec les boutons + et −, par pas de 1 U et sans descendre sous 0.
Vérifiez la dose avant l’enregistrement. Revenir au menu conserve la saisie ;
choisir à nouveau « Bolus seul » remplace la saisie en cours après confirmation
et réinitialise le compteur à 0 U.
Le bouton à roue dentée « Gérer », dans l’en-tête de toutes les étapes et du bilan,
ouvre la gestion des repas types calculés, resucrages et repas préparés avec dose à
estimer. Une indication à l’étape 3 rappelle où trouver ce bouton. Les modèles
de repas types calculés et de resucrage y sont classés par ordre alphabétique.
Le retour conserve l’écran et les informations en cours.
« Resucrage (Hypo) » permet d’ajouter des modèles composés d’un nom précisant
l’unité, par exemple « Verre de jus ». Chaque clic ajoute une unité ; les boutons + et − permettent
de modifier la quantité, et zéro retire l’élément. Le premier choix remplace
une autre saisie en cours après confirmation, sans calcul automatique d’insuline.
Les modèles de resucrage se créent, se modifient et se suppriment sous
« Gérer resucrage ». Les portions des anciens modèles restent conservées et affichées.
« Manuel » donne accès à la saisie ; « Retour au choix » conserve la saisie.

En mode manuel, recherchez ou choisissez un aliment, puis
indiquez sa quantité. Les suggestions récentes proviennent du journal existant ;
elles ne réutilisent pas les quantités ni les doses précédentes. Un repas
récurrent peut être enregistré avec « Enregistrer comme nouveau repas type calculé ». Les
modèles déjà enregistrés restent disponibles comme repas types calculés.
La recherche trouve également les repas types calculés par leur nom : les sélectionner
charge leur version enregistrée, après confirmation si la saisie contient déjà
un repas ou un bolus / malus.
Dans « Gérer », ouvrez « Gérer les repas types calculés », dépliez un repas
puis choisissez « Modifier » pour ajuster le nom, les aliments et le bolus / malus
dans son formulaire. En saisissant un nom d'aliment, sélectionnez une suggestion
Ciqual pour utiliser ses glucides ; les noms libres restent possibles. Pour créer
une variante sans modifier l'original, donnez-lui un nom différent puis choisissez
« Enregistrer comme nouveau modèle ». Un seul repas est déplié à la fois ; une confirmation est
demandée avant d'abandonner des modifications. La saisie en cours n'est pas modifiée.
« Utiliser » charge la version enregistrée du repas type calculé dans la saisie en cours,
après confirmation si nécessaire, et affiche ce repas dans « Manuel ». Vérifier
les quantités et les doses : modifier les grammes peut recalculer une dose estimée.
Le micro à côté de la recherche permet aussi de dicter un aliment ou un repas type calculé avec un
navigateur compatible.
La recherche utilise uniquement un extrait local de la table
**Anses. 2025. Table de composition nutritionnelle des aliments Ciqual 2025**,
[doi:10.5281/zenodo.17550133](https://doi.org/10.5281/zenodo.17550133),
publiée sur Zenodo sous licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Les noms et les glucides pour 100 g
proviennent des fichiers du 3 novembre 2025 ; seules les lignes ayant une valeur
numérique sont incluses (les valeurs « traces », limites et manquantes
sont exclues). La galette de sarrasin nature préemballée est également trouvée
avec « crêpe de sarrasin » ou « blé noir ». Les recherches restent locales.
Les valeurs Ciqual peuvent différer de celles de l'ancienne base. Les noms et les
doses des repas déjà enregistrés restent inchangés. Pour un ancien nom qui ne
correspond pas exactement à une entrée Ciqual, aucun glucide n'est attribué :
recherchez et choisissez l'aliment précis pour obtenir une nouvelle estimation.
Modifier ensuite son poids peut recalculer la dose. Les valeurs sont indicatives :
vérifiez l'étiquette ou la recette et la dose d'insuline avant utilisation.
Une ligne avec une quantité ou une dose mais sans nom est conservée dans le
journal sous « Aliment non renseigné ».

Pour un repas déjà préparé, par exemple à la cantine, « Repas préparé avec dose
à estimer » permet d'enregistrer une portion et une dose estimées par
l'utilisateur pour le compte connecté. Utilisez « Créer un repas préparé » sur
la page de choix, puis sélectionnez le repas créé dans la liste ; la création
ne remplace pas la saisie en cours. La dose est réutilisée telle quelle :
elle ne varie pas avec le poids. Vérifier la portion et la dose à chaque
utilisation ; la portion et la dose restent modifiables dans « Manuel » pour le
repas en cours, sans modifier le repas enregistré ni recalculer la dose. Les
écrans de détail et de modification rappellent de vérifier la portion et la dose.
Les repas enregistrés peuvent être modifiés ou supprimés dans « Gérer », sous
« Gérer les repas avec dose à estimer ». Les anciens aliments personnalisés
restent disponibles sous ce nouveau nom.

Les règles Firestore doivent limiter l'accès à
`users/{uid}/alimentsPersonnalises` et `users/{uid}/resucrages` à l'utilisateur authentifié correspondant.
Vérifier ces règles dans le projet Firebase avant utilisation.

Si le chargement des modèles de resucrage échoue avec une erreur de permissions,
ajoutez la règle suivante dans le bloc `match /databases/{database}/documents`
des règles Firestore existantes, puis publiez-les dans la console Firebase :

```firestore
match /users/{uid}/resucrages/{id} {
  allow read, write: if request.auth != null && request.auth.uid == uid;
}
```

Conservez les autres règles et vérifiez qu'aucune règle plus large ne donne
accès aux données d'un autre utilisateur.

## Export du bilan en PDF

Dans « Bilan », choisissez une période puis utilisez « Exporter PDF ». Le PDF
contient toutes les entrées de la période, pas seulement la journée affichée.
Dans le bilan, les notes et activités sont affichées comme du texte, y compris
lorsqu'elles contiennent des caractères HTML.
Chaque journée tient sur une même page lorsque sa longueur le permet ; une
journée plus longue se poursuit sur les pages suivantes. Ses entrées sont
également regroupées quand elles tiennent sur une page.
La moyenne correspond aux mesures enregistrées dans le journal et non à une
moyenne continue du capteur. Dans le bilan, un total affiché à « 0 U » peut
correspondre à une dose non précisée, notamment pour les anciennes entrées.
Le bilan et le PDF affichent le total d'insuline enregistré, sans le recalculer
à partir des aliments. Il peut donc différer du détail du repas, notamment pour
les anciennes entrées où une dose a été saisie sans nom d'aliment ; vérifiez
toute incohérence avant de partager le bilan.

Pour envoyer le bilan par mail, joignez le PDF exporté depuis votre application
de messagerie. Vérifiez le destinataire et la pièce jointe avant l'envoi.

Le PDF est créé dans le navigateur sans envoyer les données à un service
d'export ; la bibliothèque PDF est chargée depuis un CDN et nécessite une
connexion. Le fichier contient des données de santé : vérifiez son contenu
avant de le partager et conservez-le dans un endroit adapté.
Si certaines données contiennent des caractères que la police PDF ne peut pas
afficher (par exemple certains émojis), l'export est interrompu et ces données
restent dans le journal.

## Tests de non-regression

Servir la racine du projet avec un serveur web statique (par exemple l'extension
VS Code Live Server), puis ouvrir `tests.html`. Les tests utilisent une version
isolee de l'interface et des donnees fictives; ils ne lisent ni n'ecrivent dans
Firestore.