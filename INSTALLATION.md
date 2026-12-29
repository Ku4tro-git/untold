# Installer Untold

GitHub garde le code, sert les écrans et lance chaque mise en ligne. Cloudflare porte tout le reste : l'API, la base de données, vos clés et le passage qui, chaque minute, pose les questions prévues. Les deux sont gratuits à cette échelle. Seuls OpenAI, Google et Anthropic facturent quelque chose, réponse par réponse. Supabase n'a pas de rôle ici.

Suivez les étapes dans l'ordre. Chacune finit par ce que vous devez voir avant de passer à la suivante.

## 1. Ouvrir les comptes et créer les clés

Activez la validation en deux étapes sur GitHub et sur Cloudflare : ces deux comptes ouvrent toutes les portes. Installez [GitHub Desktop](https://desktop.github.com), qui envoie le dossier entier, y compris ses fichiers cachés.

Créez ensuite une clé par moteur, et gardez-les dans votre gestionnaire de mots de passe. Un moteur sans clé n'est pas interrogé, vous pourrez l'ajouter plus tard.

| Moteur | Clé | Crédit | Limite de dépense |
|---|---|---|---|
| ChatGPT | [API keys](https://platform.openai.com/settings/organization/api-keys) | Prépayé, 5 $ au moins. Le rechargement automatique est coché au départ : décochez-le | [Limits](https://platform.openai.com/settings/organization/limits), "hard spend limit". Une alerte seule n'arrête rien |
| Gemini | [AI Studio](https://aistudio.google.com/api-keys) | Prépayé, 5 $ au moins pour un nouveau compte | Dans AI Studio, Spend, Monthly spend cap |
| Claude | [API keys](https://platform.claude.com/settings/keys) | Prépayé | [Workspaces](https://platform.claude.com/settings/workspaces) : créez un espace `untold`, donnez-lui un "Monthly spend limit" et créez la clé dans cet espace. L'espace par défaut n'accepte pas de limite |

Tirez aussi au hasard un code de 24 caractères ou plus. Il servira une fois, à créer votre compte administrateur.

**Vous devez avoir** trois clés et un code dans votre gestionnaire de mots de passe.

## 2. Déposer le code sur GitHub

Créez une [organisation gratuite](https://github.com/organizations/plan) réservée à Untold. Décompressez l'archive. Dans GitHub Desktop, choisissez File, Add local repository, puis le dossier `untold`. Le logiciel propose d'y créer un dépôt : acceptez, gardez le nom `untold`, puis cliquez sur Publish repository. Choisissez l'organisation et décochez "Keep this code private" : sur l'offre gratuite, GitHub Pages ne sert que les dépôts publics. Le dépôt ne contient que du code, aucune clé.

**Vous devez voir** le dossier `.github` en tête du dépôt, sur le site de GitHub. Un premier lancement démarre dans l'onglet Actions et s'arrête en erreur : rien n'est encore réglé.

## 3. Brancher GitHub Pages

Dans le dépôt, ouvrez Settings, Pages. Sous Build and deployment, choisissez GitHub Actions comme source.

**Vous devez voir** "GitHub Actions" affiché dans le champ Source.

## 4. Préparer Cloudflare

Ouvrez une fois la page Workers & Pages : elle attribue à votre compte une adresse en workers.dev. Copiez l'Account ID, affiché sur la même page.

Ouvrez ensuite [Account API tokens](https://dash.cloudflare.com/?to=/:account/api-tokens), puis Create Token. Dans la liste Custom, prenez "Edit Cloudflare Workers", limitez le jeton à ce compte, et ajoutez la permission D1, Edit : le modèle ne la contient pas, et sans elle la base ne se crée pas.

**Vous devez avoir** un identifiant de compte et un jeton. Le jeton ne s'affiche qu'une fois.

## 5. Confier l'accès à GitHub

Dans le dépôt, ouvrez Settings, Environments, puis `cloudflare`, à créer s'il n'y est pas. Sous Deployment branches, n'autorisez que `main`. Ajoutez deux secrets d'environnement : `CLOUDFLARE_API_TOKEN` et `CLOUDFLARE_ACCOUNT_ID`.

**Vous devez voir** les deux noms dans Environment secrets. Leurs valeurs ne se relisent plus.

## 6. Mettre en ligne

Dans l'onglet Actions, choisissez "Mettre en ligne", puis Run workflow. Le lancement joue tous les tests, crée la base dans l'Union européenne, envoie l'API, puis les pages.

**Vous devez voir** deux coches vertes et, sur la page du lancement, un résumé avec l'adresse de l'application. Il liste aussi les secrets qui manquent chez Cloudflare : c'est l'étape suivante.

## 7. Donner les clés à Cloudflare

Ouvrez Workers & Pages, `untold`, Settings, Variables and Secrets. Ajoutez quatre entrées de type Secret, puis cliquez sur Deploy.

| Nom | Valeur |
|---|---|
| `OPENAI_API_KEY` | la clé d'OpenAI |
| `GEMINI_API_KEY` | la clé de Google |
| `ANTHROPIC_API_KEY` | la clé d'Anthropic |
| `CODE_INSTALLATION` | votre code tiré au hasard |

Vos clés vont de votre navigateur à Cloudflare. Elles ne passent ni par GitHub, ni par l'application.

**Vous devez voir** ces quatre noms, plus `SECRET_APPLICATION`, créé tout seul à l'étape 6. N'y touchez pas.

## 8. Créer votre compte

Ouvrez l'adresse de l'application suivie de `#/installation`. Donnez votre code, une adresse e-mail et un mot de passe. Rangez les huit codes de secours hors de cet appareil. Dans Mon compte, ajoutez une clé d'accès (empreinte ou visage), puis dans Réglages, vérifiez chaque clé API et fixez le plafond général. Il est à 30 $ par mois au départ.

**Vous devez voir** "Clé acceptée par OpenAI", et de même pour Google et Anthropic.

## 9. Faire un premier relevé à petit prix

Ajoutez un projet avec son site et trois questions. Dans sa fiche, mettez "Fois par question" à 1. Lancez un relevé depuis l'aperçu : la fenêtre annonce neuf réponses et leur coût avant de partir. Dans l'onglet Sources, ouvrez Accès des IA et lancez la vérification, qui ne coûte rien.

Quand les neuf réponses sont là, remettez "Fois par question" à 3 et ajoutez vos autres questions. Pour un deuxième site du même client, ouvrez la fiche et choisissez "Ajouter un site à ce projet".

**Vous devez voir** l'aperçu rempli, et la dépense du jour dans Dépenses.

## Si quelque chose coince

| Ce que vous lisez | Ce qu'il faut faire |
|---|---|
| "Il manque CLOUDFLARE_API_TOKEN ou CLOUDFLARE_ACCOUNT_ID" | Les secrets sont absents, ou rangés ailleurs que dans l'environnement `cloudflare`. Reprenez l'étape 5 |
| "Cloudflare refuse le jeton" | Le jeton n'a pas la permission D1, Edit, ou vise un autre compte. Reprenez l'étape 4 |
| "n'a pas encore d'adresse en workers.dev" | Ouvrez Workers & Pages une fois dans Cloudflare, puis relancez |
| "Get Pages site failed" | La source de GitHub Pages n'est pas réglée. Reprenez l'étape 3 |
| Le dossier `.github` manque dans le dépôt | Le code a été déposé par glisser-déposer. Repassez par GitHub Desktop |
| "Code refusé ou déjà utilisé" | Un code ne crée qu'un compte. Donnez une nouvelle valeur à `CODE_INSTALLATION` |
| "clé API absente ou refusée" | Vérifiez l'orthographe du nom du secret chez Cloudflare, puis que Deploy a été cliqué |
| "crédit épuisé" | Rechargez le compte du fournisseur, puis relancez le relevé |
| "L'application a changé d'adresse" | Relancez "Mettre en ligne" après tout changement de domaine |

Relancer la mise en ligne ne perd rien : la base, les clés et les comptes restent en place.

## Relier Google Search Console et Google Analytics

Facultatif, une dizaine de minutes. Employez le compte Google qui voit vos sites dans Search Console et dans Analytics.

1. Ouvrez [Google Cloud](https://console.cloud.google.com/projectcreate), nommez le projet Untold, puis cliquez sur Create.
2. Activez les trois API, une page chacune, bouton Enable : [Search Console](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com), [Analytics Data](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com), [Analytics Admin](https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com).
3. Ouvrez [Google Auth Platform](https://console.cloud.google.com/auth/overview) et cliquez sur Get started. Donnez le nom Untold et votre adresse. À l'étape Audience, prenez Personal.
4. Si Personal n'est pas proposé, prenez External, terminez, puis cliquez sur Publish app dans la page Audience. Sans ce clic, l'accord expire après sept jours.
5. Ouvrez [Clients](https://console.cloud.google.com/auth/clients), cliquez sur Create client, puis choisissez Web application.
6. Sous Authorized redirect URIs, collez l'adresse affichée dans Untold, Réglages, Search Console et Analytics. Cliquez sur Create.
7. Laissez la fenêtre ouverte : le Client secret ne s'affiche qu'une fois.
8. Chez Cloudflare, Workers & Pages, `untold`, Settings, Variables and Secrets, ajoutez `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET`, de type Secret, puis cliquez sur Deploy.
9. Dans Untold, Réglages, cliquez sur Relier Google et acceptez les deux accès.
10. Dans l'onglet Performance de chaque site, choisissez ses propriétés, puis Enregistrer.

Google ne demande pas de vérification pour un usage personnel ou pour moins de 100 utilisateurs. En External, un écran prévient que l'application n'est pas vérifiée : c'est la vôtre, vous pouvez continuer.

**Vous devez voir** les visites, les conversions et la liste des pages reprises. Si Google répond `redirect_uri_mismatch`, l'adresse de l'étape 6 diffère de celle d'Untold. Un changement chez Google peut mettre de cinq minutes à quelques heures à s'appliquer.

## Passer de la version 3 à la version 4

Décompressez la nouvelle archive à part, ouvrez-la, puis copiez ce qu'elle contient dans le dossier du dépôt en acceptant de remplacer les fichiers de même nom. Copiez le contenu, pas le dossier lui-même : le dossier du dépôt cache un sous-dossier `.git` qu'il faut garder. Dans GitHub Desktop, écrivez un résumé, puis Commit et Push. La mise en ligne part seule et ajoute quatre tables à la base. Les relevés déjà faits remplissent le terrain dans les minutes qui suivent, sans nouvel appel payant.

**Vous devez voir** l'onglet Terrain entre Aperçu et Missions, et les cases de vos derniers relevés.

## Avant de vendre des accès

GitHub [interdit](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) de se servir de Pages pour vendre un logiciel en ligne et demande de ne pas y faire passer de mots de passe. Untold n'en envoie aucun à GitHub, SECURITE.md explique comment. La première règle vise les accès vendus à des clients. Le jour où vous en vendez, faites servir les pages par Cloudflare : dans Settings, Secrets and variables, Actions, onglet Variables, créez `HEBERGEMENT` avec la valeur `cloudflare`, puis relancez la mise en ligne. L'offre reste gratuite et le dépôt peut devenir privé. Sur l'offre gratuite de GitHub, un dépôt privé n'a pas de page Environments : rangez alors les deux secrets de Cloudflare dans Settings, Secrets and variables, Actions.

Pour une adresse à vous, comme geo.monagence.fr, choisissez-la avant d'inviter quelqu'un. Chez GitHub Pages, remplissez Custom domain dans Settings, Pages, puis cochez Enforce HTTPS. L'API peut avoir la sienne : ajoutez-la chez Cloudflare (Workers & Pages, `untold`, Settings, Domains & Routes), puis indiquez-la dans une variable `ADRESSE_API`, par exemple `https://api.monagence.fr`. Si Cloudflare sert aussi les pages, cette seule adresse vaut pour l'ensemble. [Cloudflare déconseille](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) les adresses en workers.dev pour un usage professionnel.

Relancez la mise en ligne après chaque changement. Quand l'adresse des pages change, les mots de passe restent valables, mais les clés d'accès sont à recréer et les liens de partage à renvoyer.
