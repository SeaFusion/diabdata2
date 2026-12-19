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
Une ligne avec une quantité ou une dose mais sans nom est conservée dans le
journal sous « Aliment non renseigné ».

Les aliments personnalisés sont enregistrés pour le compte connecté avec une
portion habituelle et une dose fixe saisies par l'utilisateur. Lors de leur
ajout au repas, vérifier la portion et la dose : celle-ci ne varie pas avec le
poids et reste modifiable. Ils peuvent être modifiés ou supprimés dans
« Aliment personnalisé ».

Les règles Firestore doivent limiter l'accès à
`users/{uid}/alimentsPersonnalises` à l'utilisateur authentifié correspondant.
Vérifier ces règles dans le projet Firebase avant utilisation.

## Export du bilan en PDF

Dans « Bilan », choisissez une période puis utilisez « Exporter PDF ». Le PDF
contient toutes les entrées de la période, pas seulement la journée affichée.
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