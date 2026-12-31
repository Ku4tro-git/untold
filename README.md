# Untold

Untold pose les questions de vos acheteurs à ChatGPT, Gemini et Claude, une fois par relevé au départ, puis compte combien de réponses nomment votre client et combien citent son site. L'application suit plusieurs projets, chacun avec un ou plusieurs sites, repère les concurrents nommés à leur place, montre les recherches et les sites sur lesquels les moteurs s'appuient et produit un rapport à partager.

GitHub Pages sert les écrans. L'API, la base de données, vos clés et les relevés programmés tournent sur l'offre gratuite de Cloudflare. Vous ne payez que les appels aux trois API, facturés par OpenAI, Google et Anthropic. Supabase n'a pas de rôle ici : la base de Cloudflare suffit, et un projet Supabase gratuit [se met en pause](https://supabase.com/pricing) après une semaine sans activité.

## Mettre en ligne

INSTALLATION.md donne les neuf étapes, ce que vous devez voir à la fin de chacune et quoi faire quand l'une coince. Il faut un compte GitHub, un compte Cloudflare gratuit et une clé API par moteur.

Vos clés API ne passent jamais par GitHub, et le dépôt public ne contient que le code. Chaque envoi sur la branche `main` relance les tests, puis met l'application à jour. La base, les clés et les comptes restent en place. Une fois par mois, GitHub propose aussi les nouvelles versions des bibliothèques dans l'onglet Pull requests : acceptez-les, les tests passent avant toute mise en ligne.

## Projets, sites et onglets

Un projet réunit un ou plusieurs sites, trente au plus. Chaque site a sa marque, ses questions, ses concurrents, son rythme et son budget. Dans la colonne de gauche, un projet de plusieurs sites se déplie, un projet d'un seul site s'ouvre directement. Un compte client voit tous les sites de son projet et aucun autre. Un site se déplace d'un projet à l'autre depuis sa fiche : les comptes clients restent avec leur projet.

| Onglet | Ce qu'on y lit |
|---|---|
| Aperçu | L'état du terrain, une synthèse en phrases tirée des chiffres par des règles fixes, ce qui a changé, puis la présence, les citations, la place moyenne et la part de voix de chaque moteur. Dessous, les courbes, l'anneau des parts de voix et l'histogramme par catégorie |
| Terrain | Le plateau : qui tient chaque question chez chaque moteur, ce que le dernier relevé a changé, l'objectif fixé par l'agence. Les trophées, avec la phrase qui a gagné chacun, sont à côté |
| Plan d'actions | Ce qui freine la marque, en quelques actions classées par impact, avec étapes, responsable et échéance. Réservé à l'agence |
| Missions | Les questions à reprendre, les sites où figurer, les pages lues sans être citées et les robots à laisser entrer. Une mission prise est mesurée par les relevés suivants. Réservé à l'agence |
| Query fan-outs | Toutes les questions suivies. En tête, leur répartition par étape d'achat, par intention, avec ou sans marque. Le chevron d'une question ouvre une colonne par IA, avec le texte de sa réponse. À côté, les recherches que les moteurs lancent avant de répondre, et les verbatims : la phrase où chaque réponse nomme la marque |
| Sentiment | Le ton des réponses qui nomment la marque, les thèmes des éloges et des critiques, les phrases concernées, et ce que les réponses affirment contre le site du client. Réservé à l'agence |
| Sources | Les genres de sites et les formats de pages cités, puis les sites et les pages un par un, avec leur part, leur évolution, le détail par moteur et ce qui a été lu sans être cité. La vue "Sites tiers" laisse de côté la marque et ses concurrents, et donne pour chaque site la catégorie qui le fait citer, son format de page et la part des réponses où la marque est nommée aussi. À côté, l'accès des IA : ce que robots.txt laisse lire aux robots d'OpenAI, de Google et d'Anthropic |
| Performance | Les visites et les conversions venues des IA, les affichages dans AI Overviews et AI Mode, et les pages du site que les IA reprennent. Demande un compte Google relié |
| Concurrents | La place de la marque parmi celles de sa fiche, qui est nommé, dans quel ordre, chez quel moteur et dans quelle catégorie. À côté, l'écart concurrentiel : les questions où aucune réponse ne nomme la marque alors qu'au moins une nomme un concurrent, avec le logo de chaque IA qui le nomme |
| Fiche | Questions, marques, rythme, budget, lien de partage, espace client, projet. Réservé à l'agence |

La période, les fournisseurs de réponses et la catégorie choisis dans un onglet restent en place dans les autres. "Relevés choisis" remplace la période par un relevé précis, ou par tous ceux compris entre deux dates. "Comparé aux relevés" choisit de la même façon ceux à mettre en face : l'aperçu et l'onglet Concurrents ajoutent alors un tableau des deux côtés, marque par marque. Changer de filtre ou d'onglet ne coûte rien : tout vient des réponses déjà reçues. Le genre d'un site (annuaire, presse, réseau) vient d'une liste de sites connus et de quelques mots du domaine. Un site non reconnu est rangé dans "Autres sites".

La courbe est lissée entre deux relevés. Elle passe par chaque valeur mesurée et ne dépasse jamais les deux qui l'encadrent. La légende donne les chiffres d'origine du dernier relevé, ou de celui qu'on vise. Toucher un nom isole sa ligne. Le tableau, sous la courbe, les donne tous.

## Les graphiques et les catégories

L'indice de visibilité est le nombre de réponses, sur 100, qui nomment une marque. Une courbe par marque suivie le montre relevé par relevé. La part de voix est la part de chaque marque dans toutes les mentions de marques suivies : une seconde courbe donne son historique, et l'anneau celle du dernier relevé.

Untold range lui-même les questions en catégories, dans les minutes qui suivent leur ajout, avec le modèle le moins cher parmi ceux dont la clé est enregistrée. Cent questions coûtent moins d'un centime. Sans clé, plafond atteint ou après trois échecs, des mots repérés dans la question suffisent à la ranger. L'histogramme donne ensuite trois taux par catégorie : la marque est nommée, au moins un concurrent est nommé, aucune source n'est citée. Le troisième ne compte que les réponses obtenues avec une recherche web : Gemini, interrogé sans elle au départ, n'y entre pas.

L'intention d'une question (informationnelle, commerciale ou transactionnelle) et son étape d'achat (sensibilisation, considération ou décision) se lisent dans ses mots, par des règles fixes écrites dans `src/commun/intentions.ts`. Le classement se fait à l'affichage, sans appel payant ni saisie. Il peut se tromper sur une tournure rare. Le volume de recherche n'apparaît nulle part : aucune des trois IA ne le publie.

Le format d'une page citée se lit dans son adresse et son titre, par les règles de `src/commun/formats.ts`. Untold n'ouvre pas la page. Une adresse muette donne "Format non reconnu", comme celles de Gemini, qui passent par une redirection de Google. Les formats portent sur les 300 pages les plus citées de la période.

La jauge de l'onglet Concurrents donne une place parmi les marques de la fiche, d'après le nombre de réponses qui les nomment. Elle ne situe pas la marque dans son secteur, qu'Untold ne connaît pas.

## Le terrain, les missions et les trophées

Une case est une question chez un moteur. Vingt questions suivies chez trois moteurs font un terrain de soixante cases. Elle va à la marque quand plus de la moitié des réponses la nomment et qu'aucun concurrent suivi n'est nommé davantage. À égalité, elle va à la marque : l'ordre des noms change d'une réponse à l'autre et ne départage personne.

Avec une à trois réponses par case, le hasard suffit à en faire basculer beaucoup. Une case ne change donc de main qu'après deux relevés d'accord. Entre les deux elle est "à confirmer", ou "à défendre" quand la marque la tenait. Deux relevés espacés de moins de vingt heures ne comptent que pour un, le premier : en payer un de plus dans la journée ne confirme rien et ne rejoue rien. Le second prend sa place seulement s'il a reçu au moins 10 % de réponses de plus, par exemple après un essai sur trois questions. Quand un moteur ne répond pas à un relevé, ses cases gardent leur position, avec la mention "Sans réponse". Au deuxième silence de suite, elles quittent le terrain.

Le U du logo se remplit avec les cases acquises, une branche par moteur. Les paliers suivent la même part : Murmure à 10 %, Écho à 25 %, Bouche-à-oreille à 45 %, Référence à 65 %, Évidence à 85 %. Un palier se perd aussi.

Une mission part d'une piste tirée des réponses déjà reçues. L'agence la prend, fait le travail, puis indique qu'il est en ligne. Les relevés prévus mesurent la suite : elle est gagnée après deux relevés de suite au-dessus du départ avec un écart que le hasard n'explique pas, et close "sans effet" au quatrième sans progrès confirmé. Seuls les moteurs entendus au départ et après sont comparés. Le hasard garde une petite part. Avec trois réponses par case, sur des séries de 20 000 missions simulées où rien n'avait changé, entre 1 et 8 % ont quand même été déclarées gagnées. Quand la présence passait de 10 à 60 %, 9 missions sur 10 l'étaient. La présence de la marque sur toutes les autres questions s'affiche à côté, pour ne pas attribuer à une mission une hausse générale.

Trois choses manquent exprès. Aucun classement ne compare les membres de l'équipe : le prénom sur une mission sert à savoir à qui parler. Aucune série de jours n'est à entretenir. Aucun écran de jeu ne propose de payer un relevé de plus.

Un compte client voit le terrain et les trophées de ses sites, sauf si la fiche les masque. Il ne voit jamais les missions, le plan d'actions ni le sentiment.

## Le plan d'actions

Le plan se calcule à partir des mesures déjà prises, par des règles fixes et sans appel payant. Chaque action dit ce qui a été mesuré, son impact, les étapes à suivre et l'écran où vérifier. Elle reçoit un statut, un responsable, une échéance et une note. "Copier comme prompt" rassemble le tout pour l'assistant de votre choix.

Plan et missions se partagent le travail. Une action réunit plusieurs pistes et dit pourquoi elles comptent : "Figurer dans les annuaires, avis et guides cités". Une mission vise un seul de ces sites et se mesure avant et après. L'action donne le nombre de pistes et de missions en cours, et ouvre l'onglet Missions sur le bon genre.

Notée faite, une action se pose à sa date sur la courbe de visibilité de l'aperçu, avec les missions mises en ligne. Si un relevé suivant observe encore le même frein, elle revient dans "À faire". Si plus rien ne la justifie, elle passe dans "Réglées". Une hausse après une action ne prouve pas qu'elle en vient.

## Le sentiment

Après chaque relevé, le modèle le moins cher parmi ceux dont la clé est enregistrée relit les phrases qui nomment le client, huit réponses par appel. Il classe chaque réponse : favorable, neutre, avec réserve ou critique, et choisit un thème dans une liste. Les phrases et les mots affichés sont toujours recopiés de la réponse d'origine. Seules les réponses de moins de 90 jours sont lues.

Une affirmation se juge sur une seule référence, le site du client. Untold lit gratuitement son accueil et jusqu'à trois pages de faits (tarifs, contact, à propos), en respectant robots.txt, puis les relit au bout de 30 jours. Quand une réponse et le site ne peuvent pas être vrais ensemble, les deux textes s'affichent côte à côte avec leur adresse. Le site peut être en retard, et le rapprochement peut être faux : l'agence l'écarte d'un geste.

Les réponses de Gemini obtenues avec la recherche Google ne sont pas lues, car ses conditions interdisent de les analyser. Au réglage de départ, Gemini répond sans recherche et ses réponses sont lues.

## Ce que ça coûte

Tarifs publics relevés le 24 décembre 2026, en dollars. Ils se corrigent dans Réglages.

| Moteur | Modèle au départ | Lu, le million de jetons | Écrit, le million | Mille recherches web |
|---|---|---|---|---|
| ChatGPT | chat-latest | 5 | 30 | 10 |
| Gemini | gemini-3.8-flash | 1,50 | 7,50 | 14, après 5 000 offertes par mois |
| Claude | claude-sonnet-5-6 | 2 | 10 | 10 |

Pour un client suivi avec 20 questions, posées une fois chaque semaine aux trois moteurs, l'estimation est d'environ 18 $ par mois, ou 6 $ avec les modèles économiques proposés dans Réglages. "Fois par question", dans la fiche, multiplie ce montant : trois fois en coûtent 55 $. Le calcul suppose deux recherches et une réponse d'une page. Dès les cinq premiers appels, l'application remplace cette hypothèse par vos coûts constatés.

La lecture du ton coûte environ 0,01 $ pour 200 réponses qui nomment la marque, avec Claude Haiku 5.5. C'est une estimation tirée des tarifs publics. Elle passe par les mêmes plafonds que les relevés et se coupe dans Réglages.

Le plafond général est fixé à 30 $ par mois au départ, de quoi suivre un seul client de cette taille avec les modèles de départ : relevez-le ou choisissez les modèles économiques selon le nombre de clients. Une fois le plafond atteint, plus aucun appel ne part avant le mois suivant ou un relèvement de votre part. Posez aussi une limite de dépense dans la console de chaque fournisseur : elle protège vos clés même en dehors de l'application.

## Lire les chiffres

Une API ne répond pas comme l'application grand public. Une comparaison publiée sur 834 questions trouve [11 % de marques en commun](https://research.brandlight.ai/ui-vs-api.html) entre ChatGPT et son API. Les relevés servent donc à suivre une tendance et à se comparer à des concurrents mesurés de la même façon. Pour situer l'écart, collez de temps en temps une réponse vue dans l'application : elle est analysée à part, et un tableau compare les deux.

Une réponse isolée ne prouve rien. Le même moteur, interrogé deux fois, change d'avis. Au départ, chaque question est posée une fois par relevé : le taux se lit donc sur l'ensemble des questions, ou sur plusieurs relevés réunis. Pour suivre une question précise, montez "Fois par question" à trois. Chaque taux est affiché avec sa marge à 95 %, et une évolution n'est colorée que si elle dépasse le hasard. Elle se calcule sur les questions mesurées aux deux relevés : une panne ou un relevé coupé par le plafond ne passe pas pour une hausse. Un relevé qui a reçu moins de la moitié de ses réponses laisse le précédent à l'écran.

Gemini répond sans recherche Google au départ. Avec la recherche, il citerait ses sources, mais les [conditions de Google](https://ai.google.dev/gemini-api/terms#grounding-with-google-search) interdisent d'analyser et de collecter ces réponses. L'option existe dans Réglages : la décision vous revient, avec un avis juridique si l'enjeu le mérite. Sans elle, l'application mesure les mentions chez Gemini, pas les citations.

## Marques suivies et concurrents GEO

Les marques suivies sont le client et les concurrents que vous déclarez en créant sa fiche, vingt au maximum. Les concurrents GEO sont les marques que les moteurs nomment d'eux-mêmes, déclarées ou non. Dans l'aperçu et l'onglet Concurrents, un filtre passe des unes aux autres : classement, rang et courbe se recalculent. Le bilan par moteur de l'aperçu compare toujours le client aux marques suivies.

Une réponse vaut un trait. Il est vert quand elle nomme le client, souligné de bleu quand elle cite son site. Sur la courbe, les cinq premiers concurrents suivis ont chacun une couleur, qui leur reste d'un rapport à l'autre. Partout ailleurs, les autres marques sont en gris.

Les noms viennent des réponses déjà reçues, sans appel payant de plus. L'application retient un nom que le moteur met en valeur (gras, titre, puce ou tableau) dans au moins deux réponses en trois mois, puis elle le cherche dans toutes les autres, en gras ou non. Réseaux sociaux, annuaires, labels et mots courants sont écartés d'office et restent consultables sous la liste. Le tri suit des règles fixes : une commune ou un conseil peut passer, et "Écarter" le retire des calculs. Sur une longue période, le classement s'arrête aux 7 500 réponses les plus récentes. À l'inverse, un commerce dont le nom se réduit à une activité et une ville, comme "Menuiserie Dijon", n'est pas relevé et s'ajoute à la main dans la fiche.

"Suivre" fait passer une marque dans la fiche du client. Quand un nom ressemble à une marque suivie, "Réunir" le compte comme une autre écriture de cette marque. Vos clients et les rapports partagés ne voient que les marques suivies.

## Google Search Console et Google Analytics

L'onglet Performance réunit trois lectures : les pages citées dans les réponses suivies, les affichages dans l'IA de Google (Search Console) et les visites venues des assistants (Analytics). Le filtre "Citées sans visite" montre les pages qu'une réponse cite sans que personne n'en vienne. "Hors de vos questions" montre celles qu'une IA reprend alors qu'aucune question suivie ne les fait sortir.

L'accès est en lecture seule. Chaque lecture est gardée douze heures. Si Google ne répond pas, l'écran montre la précédente et le dit. INSTALLATION.md donne les étapes.

Google ne transmet pas tout. Search Console compte ses affichages IA [depuis le 18 mai 2026](https://developers.google.com/search/blog/2026/12/search-console-api-ai-platforms), sans la question posée et sans séparer AI Overviews d'AI Mode. L'application Gemini n'y est pas. Analytics range les clics venus d'AI Overviews et d'AI Mode [avec la recherche classique](https://support.google.com/analytics/answer/9756891), donc leurs conversions ne se séparent pas. Une visite ouverte depuis l'application d'un assistant arrive souvent sans origine : les visites comptées sont un minimum.

## Au quotidien

| Besoin | Où |
|---|---|
| Ajouter ou remplacer une clé API | Chez Cloudflare, Workers & Pages, `untold`, Settings, Variables and Secrets |
| Relier ou délier Google | Réglages, Search Console et Analytics |
| Mot de passe oublié | Un code de secours, ou un lien créé par un administrateur dans Équipe et accès |
| Plus aucun administrateur ne peut entrer | Donnez une nouvelle valeur à `CODE_INSTALLATION` chez Cloudflare, puis ouvrez `#/installation` pour créer un compte |
| Relever plus vite | Ajoutez chez Cloudflare la variable `TACHES_PAR_MOTEUR` : 3 réponses par moteur et par minute au départ, 10 au plus |
| Revenir à l'état de la base d'il y a quelques heures ou jours | `npx wrangler d1 time-travel restore untold --timestamp=2026-12-24T08:00:00Z`, sept jours en arrière au plus. Les comptes et les liens de partage coupés depuis reviennent avec elle, et le compteur de dépense du mois recule d'autant : vérifiez ensuite Équipe et accès, puis la fiche de chaque client |
| Garder une copie de la base | `npx wrangler d1 export untold --remote --output=../sauvegarde.sql`, à ranger comme un document confidentiel, hors du dépôt |
| Essayer sur votre ordinateur, sans clé ni appel payant | `npm run essayer`, avec des entreprises fictives |
| Lancer les tests | `npm run verifier` |

Les commandes se lancent dans ce dossier, avec [Node.js](https://nodejs.org) 22.19 ou plus récent, après un `npm ci`. Celles qui commencent par `npx wrangler` demandent aussi `npx wrangler login` la première fois.

## Limites de l'offre gratuite

| Ressource | Limite | En pratique |
|---|---|---|
| Requêtes | 100 000 par jour | très au-delà de l'usage d'une agence |
| Calcul | 10 ms par invocation | chaque réponse est traitée dans sa propre invocation pour tenir dans cette limite |
| Base | 500 Mo | environ 50 000 réponses avec leur texte. Le texte s'efface après 365 jours. Quand la base dépasse 80 % de sa taille permise, les textes partent aussi, par ordre d'ancienneté, 3 000 par nuit au maximum. Le dernier mois et toutes les mesures restent |
| Lignes écrites | 100 000 par jour | autour de 4 500 réponses par jour |
| Lignes lues | 5 millions par jour | pour un site à 20 questions suivi depuis un an, ouvrir les cinq onglets de mesure en lit environ 50 000 sur le dernier relevé et 1,4 million sur douze mois. Le résultat est gardé jusqu'à la donnée suivante, un jour au plus. Au-delà de 10 000 réponses, une longue période s'arrête aux relevés récents, et l'écran donne la date de départ. Gardez les douze mois pour les bilans : limite atteinte, l'application attend minuit UTC |

Si le journal de Cloudflare affiche souvent l'erreur 1102 (temps de calcul dépassé), des réponses payées se perdent : l'offre payante de Cloudflare, à 5 $ par mois, relève toutes ces limites. Ajoutez alors la variable `TAILLE_BASE_MO` avec la valeur `10000` pour profiter de la base plus grande.

## Avant d'ouvrir l'accès à vos clients

Les pages Mentions légales, Confidentialité et Conditions d'utilisation portent l'identité de l'éditeur, inscrite en haut de `src/interface/pages/legal.tsx`. Il y reste des passages entre crochets à compléter, puis l'ensemble est à faire relire par un juriste.

## Licences

Code écrit pour vous, sans restriction d'usage. Il s'appuie sur Preact et SimpleWebAuthn (MIT), la police Google Sans (SIL OFL 1.1, texte dans `src/interface/polices/OFL.txt`) et les icônes Lucide (ISC). ChatGPT, Gemini et Claude sont des marques de leurs éditeurs, qui ne cautionnent pas l'application.
