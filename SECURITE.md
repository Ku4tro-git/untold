# Sécurité

L'application protège trois choses : vos clés API, vos données clients et votre budget. Le tableau suit les attaques plausibles une par une. La troisième colonne indique où la défense est testée. `npm run verifier` rejoue tout, sauf `parcours`, qui ouvre un vrai navigateur avec `npm run parcours`.

| Attaque | Défense | Test |
|---|---|---|
| Mot de passe deviné, ou volé sur un autre site | Douze caractères au moins, et refus des mots de passe déjà vus dans une fuite connue. Cinq essais par quart d'heure depuis un même endroit, cent par heure pour un même compte, comptés avant la vérification. Une adresse sans compte reçoit les mêmes réponses qu'une autre | `securite` |
| Mot de passe intercepté, ou lu dans la base | Il ne quitte pas le navigateur, qui le transforme par 600 000 tours de calcul et envoie le résultat. La base n'en garde qu'une empreinte, inutilisable sans la clé maîtresse, rangée ailleurs | `securite`, `parcours` |
| Fausse page de connexion | La clé d'accès (empreinte, visage ou code de l'appareil) refuse de signer pour une autre adresse. Elle s'ajoute dans Mon compte, où l'on peut ensuite retirer le mot de passe | `securite`, `parcours` |
| Session volée | Le navigateur signe chaque requête avec une clé qu'aucun script ne peut copier (norme DPoP). Un jeton recopié ne sert donc à rien ailleurs. Session de 24 heures, fermée après 8 heures d'inactivité, révocable. Identité redemandée pour les actions sensibles | `securite`, `parcours` |
| Injection SQL : une saisie ou une réponse d'IA qui devient une requête à la base | Les valeurs partent toujours à part du texte de la requête, qui ne vient que du code. Un test relit chaque requête du serveur et refuse celle où une valeur est collée. Chaque champ reçu a un format et une longueur, et un champ non prévu est refusé. Une apostrophe reste permise, enregistrée comme du simple texte | `injection` |
| Requête déclenchée depuis un autre site | Aucun cookie. L'API ne répond qu'aux pages de l'application, et celle-ci refuse de s'afficher dans le cadre d'un autre site | `securite`, `parcours` |
| Signature interceptée et rejouée | Défi signé, valable cinq minutes, lié à son usage et au navigateur, consommé une seule fois | `securite` |
| Client qui essaie de lire un autre client | Droits déclarés sur chaque route, le code ne compile pas sans eux. L'appartenance est vérifiée avant toute lecture. Un compte client et un rapport partagé ne reçoivent ni les coûts, ni les concurrents que l'agence n'a pas déclarés, ni les missions, ni le plan d'actions, ni le sentiment. Le terrain et les trophées suivent le réglage de la fiche, vérifié à chaque requête. Un test passe en revue toutes les routes avec chaque rôle | `securite`, `concurrents`, `onglets`, `jeu` |
| Compte client qui profite d'un changement de projet | Un compte client ouvre les sites de son projet, vérifié à chaque requête. Quand son site est déplacé ou supprimé, le compte passe à un autre site du même projet. Si le projet n'a plus d'autre site, le déplacement est refusé tant que des accès clients existent. Ces conditions sont relues dans la transaction qui déplace le site, pour que deux gestes au même instant ne les contournent pas. Faire entrer un site dans un projet que des clients consultent demande un administrateur, et s'écrit au journal | `onglets` |
| Serveur poussé à appeler une adresse interne | La vérification de robots.txt et la lecture du site du client n'acceptent qu'un domaine enregistré dans la fiche, en HTTPS, et ne suivent une redirection que vers ce domaine. Elles s'arrêtent après trois redirections, huit secondes, 500 Kio pour robots.txt ou 160 Kio pour une page. Au plus quatre pages sont lues, celles que robots.txt permet | `onglets`, `sentiment` |
| Consigne cachée dans une réponse d'IA ou sur le site du client | Le modèle qui lit le ton ne rend que des numéros et des mots d'une liste fermée. Une citation n'est gardée que si elle se trouve dans le texte d'origine | `sentiment` |
| Script caché dans la réponse d'une IA | Les réponses s'affichent comme du texte. Adresses limitées à http et https. Politique de contenu stricte, sans script en ligne, avec Trusted Types | `releves`, `parcours` |
| Formule piégée dans un export CSV | Cellules neutralisées avant l'écriture du fichier, y compris pour un tableur qui couperait les phrases à la virgule ou à la tabulation | `coeur` |
| Fuite des clés API | Elles restent chez Cloudflare, chiffrées, et ne passent jamais par GitHub. L'interface ne les reçoit pas, la base ne les contient pas. Hôtes des trois fournisseurs inscrits dans le code, redirections refusées, messages d'erreur expurgés | `releves`, `mise-en-ligne` |
| Accès à Google détourné | Deux permissions en lecture seule, sans droit de modifier. L'accord est lié à la session qui le demande, valable dix minutes, protégé par PKCE. Le jeton est chiffré dans la base avec une clé tirée des secrets de Cloudflare, et aucun écran ne le reçoit. Un site ne se relie qu'à une propriété visible du compte Google. Les membres de l'agence voient la liste de ces propriétés, les comptes client seulement les chiffres de leur site | `google`, `securite` |
| Dépense qui s'emballe | Plafond général et par client, réglable par les seuls administrateurs. Un montant est réservé dans la base avant chaque appel, même quand plusieurs passages se chevauchent, puis remplacé par la consommation déclarée. Un appel facturé mais raté compte aussi, et n'est retenté qu'une fois | `budget` |
| Ancien collègue, appareil perdu | Désactiver un compte coupe ses sessions, ses invitations en attente et ses liens de partage. Changer de mot de passe ou retirer une clé d'accès ferme les autres sessions. Un lien de nouveau mot de passe annule aussi les clés d'accès et les codes de secours d'avant | `securite` |
| Base recopiée par un tiers | Jetons de session, invitations, liens de partage et codes de secours stockés sous forme d'empreintes | `securite` |
| Bibliothèque ou mise en ligne détournée | Trois dépendances directes en production, 27 paquets en tout, versions figées, scripts d'installation désactivés, aucune ressource chargée d'un autre site. Actions GitHub figées à une version exacte, sans droit d'écriture sur le code. Le jeton de Cloudflare n'est donné qu'à l'étape qui envoie l'API | `npm audit`, `mise-en-ligne` |

Le journal garde un an les connexions, invitations, partages et changements de réglages. Une ligne écrite ne se modifie pas, et l'adresse IP n'y figure que sous forme d'empreinte.

## Ce qui reste à votre charge

Les comptes GitHub et Cloudflare ouvrent toutes les portes : activez la validation en deux étapes sur les deux. Qui peut écrire dans le dépôt peut changer la page où se tapent les mots de passe.

Réservez à Untold une organisation GitHub, ou un domaine. Pour un navigateur, toutes les pages en `monagence.github.io` forment un seul site : une autre page du même compte, piégée, pourrait se servir de la session ouverte dans Untold.

Sur les comptes administrateurs, ajoutez une clé d'accès puis retirez le mot de passe, il ne restera rien à taper sur une imitation. Rangez les codes de secours ailleurs que sur l'appareil qui porte la clé.

Chez OpenAI, Google et Anthropic, créez une clé réservée à cette application et fixez une limite de dépense mensuelle.

Un lien de partage s'ouvre sans compte : toute personne qui le reçoit peut lire le rapport jusqu'à son expiration. Donnez-lui une durée courte, ou invitez le client avec un compte en lecture seule.

## En cas de doute

Si une clé API ou le jeton de Cloudflare a pu être vu, révoquez-le chez celui qui l'a émis, puis enregistrez le nouveau à la même place.

Pour un appareil perdu ou volé, son propriétaire ferme la session et retire la clé d'accès dans Mon compte. Un administrateur peut aussi désactiver le compte dans Équipe et accès.

Si vous soupçonnez une intrusion, `npx wrangler d1 execute untold --remote --command "DELETE FROM sessions"` déconnecte tout le monde, et le journal montre les connexions récentes. Renouveler le secret `SECRET_APPLICATION` annule en plus tous les mots de passe et les codes de secours. Seules les clés d'accès ouvrent encore : à défaut, donnez une nouvelle valeur à `CODE_INSTALLATION`, créez un compte administrateur avec elle, puis envoyez à chacun un lien de nouveau mot de passe.

## Limites connues

GitHub Pages ne laisse pas poser d'en-têtes de sécurité. La politique de contenu est donc écrite dans la page, et l'application vérifie elle-même qu'elle n'est pas encadrée. Quand Cloudflare sert les pages, ces protections passent aussi par les en-têtes.

Le serveur ne voit jamais le mot de passe. Sa longueur et la recherche dans les fuites se vérifient donc dans le navigateur, et le résultat du calcul suffit à entrer dans Untold, pas sur un autre site. Pour la recherche, cinq caractères d'une empreinte partent chez Have I Been Pwned. Si le service ne répond pas, seule la longueur est exigée.

Quelqu'un qui connaît l'adresse e-mail d'un compte peut en bloquer la connexion par mot de passe pendant une heure, avec cent essais ratés. La clé d'accès et les codes de secours continuent de fonctionner.

Un visiteur déterminé peut épuiser les 100 000 requêtes quotidiennes de l'offre gratuite et rendre l'application indisponible jusqu'à minuit UTC. Il n'accède à aucune donnée et ne déclenche aucun appel payant. Avec votre propre domaine, une règle de pare-feu Cloudflare réduit ce risque.

Le montant réservé avant un appel est une estimation, car le prix exact n'est connu qu'après. Le plafond peut donc être dépassé, dans la limite des réponses déjà parties : une dizaine par minute au réglage de départ. La limite de dépense fixée chez chaque fournisseur reste le dernier filet.

Le limiteur de débit de Cloudflare compte par centre de données et reste approximatif. Il protège les ressources. Les essais de mot de passe sont comptés à part, dans la base, et les secrets tirés au hasard comptent au moins 80 bits.

Les questions partent chez trois fournisseurs aux États-Unis. Pour lire le ton, les phrases qui nomment le client et des passages publics de son site partent chez l'un d'eux. N'y écrivez pas de données personnelles ni d'informations confidentielles sur un client.

L'application a été testée par son auteur. Deux relectures automatiques, faites par d'autres agents que celui qui l'a écrite, ont porté sur la première version, sur les projets et onglets de la version 3, et sur le terrain, les missions et les trophées de la version 4. Elles ont trouvé des défauts, corrigés et couverts par des tests. La connexion par mot de passe et le passage à GitHub Pages n'ont pas eu de seconde lecture. Aucun cabinet indépendant ne l'a auditée, et elle n'a pas encore tourné sur de vrais comptes GitHub et Cloudflare.
