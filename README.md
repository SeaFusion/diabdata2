# diabdata2

Les boutons « Enregistrer » des deux premières étapes ouvrent le récapitulatif.
L'enregistrement définitif se fait après vérification à l'étape 5. Il inclut
toutes les informations saisies, même celles des étapes intermédiaires.

## Composition rapide des repas

Dans « Repas & insuline rapide », choisissez un modèle ou un aliment personnalisé
pour afficher son détail et ajuster le bonus / malus. Un choix remplace le repas
en cours après confirmation. « Manuel » donne accès à la saisie et à la gestion
des modèles et aliments personnalisés ; « Retour au choix » conserve la saisie.

En mode manuel, recherchez ou choisissez un aliment, puis
indiquez sa quantité. Les suggestions récentes proviennent du journal existant ;
elles ne réutilisent pas les quantités ni les doses précédentes. Un repas
récurrent peut être enregistré avec « Enregistrer ce repas comme modèle ».
Le micro à côté de la recherche permet aussi de dicter un aliment avec un
navigateur compatible.

Les aliments personnalisés sont enregistrés pour le compte connecté avec une
portion habituelle et une dose fixe saisies par l'utilisateur. Lors de leur
ajout au repas, vérifier la portion et la dose : celle-ci ne varie pas avec le
poids et reste modifiable. Ils peuvent être modifiés ou supprimés dans
« Aliment personnalisé ».

Les règles Firestore doivent limiter l'accès à
`users/{uid}/alimentsPersonnalises` à l'utilisateur authentifié correspondant.
Vérifier ces règles dans le projet Firebase avant utilisation.

## Tests de non-regression

Servir la racine du projet avec un serveur web statique (par exemple l'extension
VS Code Live Server), puis ouvrir `tests.html`. Les tests utilisent une version
isolee de l'interface et des donnees fictives; ils ne lisent ni n'ecrivent dans
Firestore.