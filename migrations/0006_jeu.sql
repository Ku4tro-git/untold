-- Le jeu : une case est une question chez un moteur, une manche est un relevé fini et arbitré. Tout se calcule avec les
-- réponses déjà en base, sans appel payant.

-- 1 tant que les manches d'un site ne tiennent pas compte de ses dernières données.
ALTER TABLE clients ADD COLUMN a_arbitrer INTEGER NOT NULL DEFAULT 0 CHECK (a_arbitrer IN (0, 1));
-- Arbitrages commencés sans aller au bout. Au troisième, le site attend une demande nouvelle ou le ménage de la nuit.
ALTER TABLE clients ADD COLUMN essais_arbitrage INTEGER NOT NULL DEFAULT 0;
-- 0 : les comptes clients ne voient ni le terrain ni les trophées.
ALTER TABLE clients ADD COLUMN jeu_client INTEGER NOT NULL DEFAULT 1 CHECK (jeu_client IN (0, 1));
CREATE INDEX clients_a_arbitrer ON clients (a_arbitrer) WHERE a_arbitrer = 1;

-- Les douze dernières manches de chaque site, pas davantage. Chaque arbitrage les réécrit toutes : un nom corrigé ou un
-- concurrent ajouté refait l'histoire entière, et ne passe jamais pour une case prise à la dernière manche.
CREATE TABLE manches (
  releve_id TEXT PRIMARY KEY REFERENCES releves (id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  date INTEGER NOT NULL,
  -- Nombres de cases, prêts à afficher : en tout, puis moteur par moteur.
  bilan TEXT NOT NULL,
  par_moteur TEXT NOT NULL,
  -- Seulement sur la dernière manche, où chaque case porte toute son histoire : question, moteur, une lettre par manche,
  -- réponses, dont celles qui nomment le client, traits, concurrent le plus présent, réponses qui le nomment, et tous ceux qui passent la moitié.
  cases TEXT
) STRICT;
CREATE INDEX manches_par_client ON manches (client_id, date);

CREATE TABLE trophees (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  genre TEXT NOT NULL CHECK (genre IN (
    'premier_mot', 'premiere_source', 'trois_voix', 'seul_en_scene', 'carton_plein', 'renversement', 'cinq_de_suite',
    'devant', 'theme', 'moitie', 'portes_ouvertes', 'mission')),
  -- Concurrent dépassé, thème ou mission, tel qu'il s'écrivait ce jour-là.
  sujet TEXT NOT NULL DEFAULT '',
  -- Identifiant du concurrent ou nom du thème : un concurrent renommé ne se dépasse pas deux fois.
  sujet_id TEXT NOT NULL DEFAULT '',
  gagne_le INTEGER NOT NULL,
  releve_id TEXT REFERENCES releves (id) ON DELETE SET NULL,
  -- Réponse qui le prouve. Sans clé étrangère : quand sa question est supprimée, le trophée reste, avec sa phrase.
  reponse_id TEXT,
  -- La phrase est recopiée ici pour survivre à l'effacement des textes anciens.
  preuve TEXT,
  UNIQUE (client_id, genre, sujet_id)
) STRICT;

-- Aucune colonne ne compte quoi que ce soit par personne, et c'est voulu : un classement des salariés serait un contrôle
-- de leur activité, que le droit du travail encadre. Le prénom dit seulement à qui parler.
CREATE TABLE missions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  genre TEXT NOT NULL CHECK (genre IN ('question', 'site', 'page', 'acces')),
  titre TEXT NOT NULL,
  note TEXT,
  -- La cible. Pour un accès, "domaine" est le site dont robots.txt a été vérifié.
  question_id TEXT REFERENCES questions (id) ON DELETE CASCADE,
  domaine TEXT,
  url TEXT,
  moteur TEXT CHECK (moteur IN ('chatgpt', 'gemini', 'claude')),
  statut TEXT NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'a_verifier', 'gagnee', 'sans_effet', 'abandonnee')),
  par TEXT,
  cree_le INTEGER NOT NULL,
  fait_le INTEGER,
  clos_le INTEGER,
  depart TEXT NOT NULL,
  -- Version des marques qui a servi à lire le départ. Dépassée, le départ se mesure à nouveau : sans cela, une écriture
  -- du nom ajoutée dans la fiche ferait gagner la mission.
  lecture INTEGER NOT NULL,
  mesures TEXT NOT NULL DEFAULT '[]'
) STRICT;
CREATE INDEX missions_par_client ON missions (client_id);
-- Deux personnes qui prennent la même piste au même instant n'ouvrent qu'une mission.
CREATE UNIQUE INDEX une_mission_par_cible ON missions (client_id, genre, COALESCE(question_id, url, moteur, domaine))
  WHERE statut IN ('en_cours', 'a_verifier');

CREATE TABLE objectifs (
  client_id TEXT PRIMARY KEY REFERENCES clients (id) ON DELETE CASCADE,
  cible INTEGER NOT NULL,
  echeance INTEGER NOT NULL,
  -- Cases acquises le jour où il a été fixé.
  depart INTEGER NOT NULL,
  cree_le INTEGER NOT NULL,
  atteint_le INTEGER
) STRICT;

-- Supprimer un site supprime ses relevés un par un. Sans ces index, chacun relirait toutes les réponses de tous les sites.
CREATE INDEX trophees_par_releve ON trophees (releve_id);
CREATE INDEX reponses_par_releve ON reponses (releve_id);

-- Un site déjà suivi remplit son terrain tout seul, avec ses relevés passés.
UPDATE clients SET a_arbitrer = 1 WHERE EXISTS (SELECT 1 FROM releves r WHERE r.client_id = clients.id AND r.recues > 0);
