# Identité

**Produit.** Untold pose les mêmes questions à trois IA, relevé après relevé, et compte combien de réponses nomment le client d'une agence, avec quelles sources.

**Caractère.** Scrupuleux, patient, direct.

**Monde.** Le dépouillement d'un scrutin : une question, plusieurs répondants, un trait par réponse, les totaux en bout de ligne.

**Moments.** Le tracé du terrain, où le U du logo se remplit avec les résultats du site, et la phrase d'une IA où le nom du client apparaît au feutre.

**Signature.** Le trait. Une réponse vaut un trait dans tous les écrans, et dans le logo un trait vaut un moteur.

## Le nom

"Untold" se dit en anglais de ce qui n'a pas encore été raconté. L'application compte les réponses où une IA parle du client et celles où elle l'oublie : le nom désigne la part qui manque, celle sur laquelle l'agence travaille. Il prend une majuscule dans les textes et s'écrit `untold` dans une adresse web ou un nom de fichier.

Le 24 décembre 2026, TMview affiche une marque de l'Union européenne UNTOLD enregistrée dans les classes 9, 35 et 42, celles du logiciel et du marketing (numéro 015482342, demande de 2016). Son titulaire, UNTOLD UNIVERSE, détient aussi "UNTOLD festival". Avant un usage public ou commercial, demandez l'avis d'un conseil en propriété industrielle ou changez de nom.

## Le logo

Trois traits, un par moteur, partent de trois hauteurs et se rejoignent dans la branche pleine du U, aussi large que les trois réunis. Chaque moteur donne son propre chiffre, l'agence en retient un. Le U remplace la première lettre du nom. Seul, il sert de signe, pour une icône ou une photo de profil. Les cinq autres lettres sont dessinées d'après Google Sans Text.

Il s'utilise à plat, dans une seule couleur, sans contour ni ombre : #151917 sur fond clair, #e9edeb sur fond sombre, menthe #e6fff3 sur le vert ou le bleu. Laissez autour de lui un vide égal à la largeur de la branche pleine, soit un quart du U. Hauteur minimale : 16 pixels à l'écran, 5 millimètres sur papier. Le tracé est dans `src/interface/composants/logo.tsx`, les icônes dans `src/interface/public`. Celle de l'onglet s'éclaircit d'elle-même dans un navigateur sombre.

Aucune recherche d'antériorité n'a porté sur ce dessin. Demandez-la en même temps que celle du nom.

## La notation

| Dessin | Sens |
|---|---|
| Trait vert | la réponse nomme le client |
| Soulignement bleu, sous le trait ou seul | elle cite son site, et un lien se souligne |
| Point gris | elle ne le nomme pas |

Le bilan de l'aperçu et le rapport partagé placent les totaux en tête, avec le signe devant son nom : ils n'ont donc besoin ni de cartes de chiffres ni de légende. L'onglet Query fan-outs montre les traits question par question. Dans "Qui est nommé" et dans la liste des projets, les traits se comptent par paquets de cinq. Quand il y a trop de réponses pour la largeur, la suite devient une barre de même longueur.

## Le terrain

| Case | Sens |
|---|---|
| Contour pointillé | libre : aucune marque suivie ne s'impose |
| Gris soutenu, avec un nom | prise par ce concurrent |
| Gris clair | disputée : la marque est nommée, un concurrent l'est davantage |
| Vert pâle | à confirmer : gagnée au dernier relevé |
| Vert plein, contour vert | tenue : deux relevés d'accord |
| Contour vert, sans fond | à défendre : acquise, mais le dernier relevé dit le contraire |

Le contour dit ce qui est acquis, le fond ce que dit le dernier relevé. Le mot est toujours écrit dans la case : la couleur ne porte jamais seule l'information.

Le tracé reprend les trois branches du logo, une par moteur, de l'extérieur vers l'intérieur : ChatGPT, Gemini, Claude. Chacune avance avec les cases acquises, en vert plein, puis avec celles qui attendent une confirmation, en vert pâle. C'est la seule version du signe qui prend une couleur et change de forme. Elle ne remplace pas le logo et ne sort pas de l'application.

Les douze signes des trophées sont faits des mêmes éléments : trait vert, soulignement bleu, trait ou point gris. Un trophée non gagné est en gris.

À la première visite après un relevé, les cases qui ont changé se retournent une fois, dans l'ordre du plateau, et le nom de la marque se surligne dans la phrase d'un nouveau trophée. Une perte se retourne comme un gain. Aucun son, aucun confetti, aucun compteur qui défile. Un appareil réglé pour réduire les animations montre directement le résultat.

## Couleurs

Deux couleurs principales, froides, sont réservées au client : le vert quand une réponse le nomme, le bleu quand elle cite son site. Cinq couleurs secondaires, douces, vont à ses concurrents suivis et ne servent que sur les courbes et l'anneau des parts de voix, là où des lignes se croisent et où des parts se touchent. Dans une liste, le nom écrit devant suffit : les traits des autres marques y sont gris. Un bouton, un titre ou un menu ne porte aucune des sept. Une huitième, le pêche, ne sert qu'aux blocs du profil des questions, du clair au soutenu. Les logos des fournisseurs gardent les couleurs de leurs marques, seule exception à cette palette.

| Couleur | Rôle | Clair | Sombre |
|---|---|---|---|
| Vert | le client est nommé | #4ba091 | #3b9683 |
| Bleu | son site est cité | #3d6cae | #a2caff |
| Ocre | premier concurrent | #ccb154 | #b8a764 |
| Terre cuite | deuxième | #cf755e | #ffc0af |
| Lavande | troisième | #908dda | #7e71ad |
| Rose | quatrième | #ee99c7 | #cc90bc |
| Brun | cinquième | #7a6952 | #a66c43 |
| Gris | sites tiers, marques sans couleur | #8a938e | #77817c |
| Gris clair | barres sans marque, ton neutre | #b4bcb8 | #5f6964 |
| Pêche | étapes d'achat, intention, avec ou sans marque | #eba679 | #94674c |
| Vert, texte foncé dessus | case tenue, branche acquise du tracé | #4ba091 | #3b9683 |
| Vert pâle | nom du client surligné, case à confirmer | #d3eee4 | #1d4238 |
| Gris soutenu | case prise par un concurrent | #e0e5e2 | #313935 |
| Bleu pâle | page de son site surlignée | #dfe8f9 | #263a5a |
| Vert très pâle | marge d'erreur de sa courbe | #e6f4ef | #1b2c27 |

| Fonds et textes | Clair | Sombre |
|---|---|---|
| Page | #ffffff | #121514 |
| Carte et champ | #ffffff | #191d1b |
| Surface haute | #f2f4f3 | #242a27 |
| Texte, boutons principaux | #222826 | #e9edeb |
| Texte secondaire | #555e59 | #a9b2ad |
| Texte atténué | #67706b | #8f9994 |

Un concurrent prend la première couleur libre en entrant dans la fiche et la garde tant qu'il est suivi, quel que soit son rang : d'un mois à l'autre, un rapport montre la même marque dans la même couleur. À partir du sixième, les concurrents restent en gris. Quand l'un des cinq part, sa couleur va au plus ancien de ceux qui n'en avaient pas.

Sur la courbe, le client a une ligne de 4 pixels, contre 2,5 pour les autres, posée sur sa marge d'erreur. Les lignes sont lissées entre deux relevés sans jamais dépasser une valeur mesurée. Un trait continu désigne une marque qui a sa couleur, un trait interrompu une marque grise. Dans l'histogramme par catégorie, le vert est au client et le gris à l'ensemble des concurrents. Des hachures grises comptent les réponses qui ne citent aucune source. Dans une réponse, une marque suivie est soulignée, une marque hors de la fiche l'est en pointillé. Dans la jauge des places, la case du client est verte et les autres sont grises.

Chaque graphique vit dans une carte : même fond blanc que la page en clair, un cran plus clair qu'elle en sombre, filet de 1 pixel, coins de 12, aucune ombre. Les tableaux restent posés sur la page. Le numéro d'une action et l'aiguille de la jauge prennent la couleur du texte. Les noms et les valeurs d'une courbe se lisent dans sa légende, à droite sur un écran large et dessous sur un téléphone. Une répartition qui fait cent se dessine en blocs, du pêche clair au pêche soutenu dans l'ordre du parcours d'achat, avec la part écrite dedans. Un classement se dessine en barres pâles, derrière le texte. Une barre se lit dans un rail qui va de 0 à 100.

Dans l'onglet Sentiment, les blocs et les barres des tons sont verts pour favorable, ambrés pour une réserve, corail pour une critique, gris pour neutre. L'ordre ne change jamais et les nombres sont écrits à côté. Sur la courbe, une action terminée est un trait vertical pointillé, gris, avec un numéro repris dans la liste en dessous.

Tous les textes dépassent un contraste de 4,5 sur leur fond. Le vert, le bleu et le gris des traits dépassent 3. Les teintes des concurrents, plus claires, dépassent 2 : la légende écrit toujours leur nom et leur valeur. Les couleurs qui se croisent sur un graphique se distinguent deux à deux dans les deux thèmes, pour une vision courante comme pour une personne qui ne perçoit pas le rouge ou le vert. `tests/couleurs.test.ts` le mesure : pour changer une teinte, modifiez `src/interface/style.css`, puis lancez les tests.

## Typographie

Google Sans Text partout : titres, chiffres, boutons, champs, codes. C'est le dessin de Google Sans réglé pour le texte courant (axe de taille optique à 17). Une seule famille, graisses 400 et 500, chiffres de même largeur, casse de phrase, aucun espacement de lettres.

Google publie la famille sous licence SIL OFL 1.1 depuis décembre 2025, ce qui permet de l'utiliser et de la livrer avec l'application. Deux fichiers suffisent, 55 Ko en tout, servis avec les pages. Rien n'est demandé à Google Fonts.

## Mise en page

La colonne est du texte, sans icône devant les mots : en haut les projets, au milieu les onglets du site ouvert, en bas la gestion. La page ouverte s'y lit à sa graisse. Un chevron signale ce qui se déplie : un projet de plusieurs sites, une question et ses réponses. Un onglet qui réunit plusieurs vues les propose sous le titre, sur un palier de fond. Sur téléphone, les onglets défilent sous le titre. Un seul bouton plein par écran, les autres gestes sont des liens soulignés. Un filtre est un mot et son chevron, sans cadre, placé à côté de ce qu'il change. Les filets sont réservés aux lignes de la feuille et aux tableaux qui se lisent d'un bord à l'autre, le reste est séparé par du vide. Une icône ne sert que là où il n'y a pas de mot : ouvrir le menu, fermer, montrer un mot de passe, signaler une erreur. Les logos de ChatGPT, Gemini et Claude font exception : ils précèdent le nom du fournisseur partout où il est écrit. Dans le tableau d'écart concurrentiel, ils le remplacent, en couleur quand il nomme le concurrent et en gris sinon, avec la phrase complète pour un lecteur d'écran. Le nombre de concurrents y est dans une pastille ronde, la seule de l'application.

## Ton

Phrases courtes, chiffres avec leur base ("29 sur 72"), aucune promesse. Un écart qui tient dans la marge d'erreur se dit "trop peu pour conclure".
