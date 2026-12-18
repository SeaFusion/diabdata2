# diabdata2

Une glycémie peut être enregistrée directement depuis la première étape. Si
d'autres informations ont déjà été saisies, une confirmation indique qu'elles
seront enregistrées elles aussi.
L'étape suivante permet d'ajouter une activité ou une note et de les enregistrer
avec la glycémie sans passer par les étapes repas et insuline.

## Composition rapide des repas

Dans « Repas & insuline rapide », recherchez ou choisissez un aliment, puis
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