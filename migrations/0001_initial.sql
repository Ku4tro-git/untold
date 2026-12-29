-- Schéma d'Untold. Dates en millisecondes UTC, montants en millionièmes de dollar.

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'actif' CHECK (statut IN ('actif', 'pause')),
  pays TEXT NOT NULL DEFAULT 'FR',
  ville TEXT,
  region TEXT,
  fuseau TEXT NOT NULL DEFAULT 'Europe/Paris',
  moteurs TEXT NOT NULL DEFAULT '["chatgpt","gemini","claude"]',
  frequence TEXT NOT NULL DEFAULT 'hebdomadaire' CHECK (frequence IN ('quotidien', 'hebdomadaire', 'mensuel', 'manuel')),
  jour INTEGER NOT NULL DEFAULT 1 CHECK (jour BETWEEN 1 AND 28),
  heure INTEGER NOT NULL DEFAULT 5 CHECK (heure BETWEEN 0 AND 23),
  repetitions INTEGER NOT NULL DEFAULT 3 CHECK (repetitions BETWEEN 1 AND 10),
  plafond_micro INTEGER CHECK (plafond_micro IS NULL OR plafond_micro >= 0),
  prochain_releve INTEGER,
  -- Augmente quand une marque change : les réponses déjà en base sont alors relues.
  version_marques INTEGER NOT NULL DEFAULT 1,
  -- 1 tant qu'il reste des réponses lues avec d'anciennes marques.
  a_relire INTEGER NOT NULL DEFAULT 0 CHECK (a_relire IN (0, 1)),
  -- Augmente à chaque donnée nouvelle : les vues calculées deviennent périmées.
  version_donnees INTEGER NOT NULL DEFAULT 1,
  cree_le INTEGER NOT NULL
) STRICT;

CREATE INDEX clients_a_relever ON clients (prochain_releve) WHERE prochain_releve IS NOT NULL;
CREATE INDEX clients_a_relire ON clients (a_relire) WHERE a_relire = 1;

CREATE TABLE marques (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  est_client INTEGER NOT NULL DEFAULT 0 CHECK (est_client IN (0, 1)),
  casse INTEGER NOT NULL DEFAULT 0 CHECK (casse IN (0, 1)),
  variantes TEXT NOT NULL DEFAULT '[]',
  domaines TEXT NOT NULL DEFAULT '[]',
  cree_le INTEGER NOT NULL
) STRICT;

CREATE INDEX marques_par_client ON marques (client_id);
CREATE UNIQUE INDEX une_seule_marque_cliente ON marques (client_id) WHERE est_client = 1;

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  texte TEXT NOT NULL,
  theme TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  cree_le INTEGER NOT NULL
) STRICT;

CREATE INDEX questions_par_client ON questions (client_id);

CREATE TABLE releves (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  origine TEXT NOT NULL CHECK (origine IN ('planifie', 'manuel')),
  statut TEXT NOT NULL DEFAULT 'encours' CHECK (statut IN ('encours', 'termine', 'interrompu')),
  motif TEXT,
  prevues INTEGER NOT NULL,
  recues INTEGER NOT NULL DEFAULT 0,
  cree_le INTEGER NOT NULL,
  termine_le INTEGER
) STRICT;

CREATE INDEX releves_par_client ON releves (client_id, cree_le);
-- Un client n'a jamais deux relevés en cours, même si deux personnes cliquent en même temps.
CREATE UNIQUE INDEX un_releve_a_la_fois ON releves (client_id) WHERE statut = 'encours';

CREATE TABLE taches (
  id TEXT PRIMARY KEY,
  releve_id TEXT NOT NULL REFERENCES releves (id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  moteur TEXT NOT NULL CHECK (moteur IN ('chatgpt', 'gemini', 'claude')),
  statut TEXT NOT NULL DEFAULT 'attente' CHECK (statut IN ('attente', 'encours', 'echec')),
  essais INTEGER NOT NULL DEFAULT 0,
  pas_avant INTEGER NOT NULL,
  bail_jusqua INTEGER,
  -- Montant bloqué pendant l'appel, pour que le plafond tienne même avec des appels simultanés.
  reserve_micro INTEGER NOT NULL DEFAULT 0,
  erreur TEXT,
  detail TEXT
) STRICT;

CREATE INDEX taches_a_faire ON taches (statut, moteur, pas_avant);
CREATE INDEX taches_par_releve ON taches (releve_id, statut);

CREATE TABLE reponses (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  releve_id TEXT REFERENCES releves (id) ON DELETE CASCADE,
  moteur TEXT NOT NULL CHECK (moteur IN ('chatgpt', 'gemini', 'claude')),
  -- 'api' : posée par un relevé. 'application' : recopiée à la main depuis l'application du moteur.
  origine TEXT NOT NULL DEFAULT 'api' CHECK (origine IN ('api', 'application')),
  modele TEXT,
  texte TEXT,
  sources TEXT NOT NULL DEFAULT '[]',
  requetes TEXT NOT NULL DEFAULT '[]',
  noms TEXT NOT NULL DEFAULT '[]',
  mentions TEXT NOT NULL DEFAULT '[]',
  nomme INTEGER NOT NULL DEFAULT 0 CHECK (nomme IN (0, 1)),
  cite INTEGER NOT NULL DEFAULT 0 CHECK (cite IN (0, 1)),
  -- 0 quand la recherche web du moteur était coupée : cette réponse ne pouvait citer aucune source.
  recherche INTEGER NOT NULL DEFAULT 1 CHECK (recherche IN (0, 1)),
  rang INTEGER,
  extrait TEXT,
  tronquee INTEGER NOT NULL DEFAULT 0,
  version_marques INTEGER NOT NULL,
  -- Relectures ratées. À la troisième, la réponse garde sa dernière lecture et laisse passer les autres.
  echecs_relecture INTEGER NOT NULL DEFAULT 0,
  cout_micro INTEGER NOT NULL DEFAULT 0,
  cree_le INTEGER NOT NULL
) STRICT;

CREATE INDEX reponses_par_client ON reponses (client_id, cree_le);
CREATE INDEX reponses_par_question ON reponses (question_id, cree_le);
CREATE INDEX reponses_a_relire ON reponses (client_id, version_marques) WHERE texte IS NOT NULL;

CREATE TABLE depenses (
  mois TEXT NOT NULL,
  client_id TEXT NOT NULL,
  moteur TEXT NOT NULL,
  -- Modèle, recherches permises et tarifs du moment : le coût moyen repart de zéro quand l'un change.
  profil TEXT NOT NULL,
  appels INTEGER NOT NULL DEFAULT 0,
  recherches INTEGER NOT NULL DEFAULT 0,
  jetons_entree INTEGER NOT NULL DEFAULT 0,
  jetons_sortie INTEGER NOT NULL DEFAULT 0,
  cout_micro INTEGER NOT NULL DEFAULT 0,
  cout_max_micro INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (mois, client_id, moteur, profil)
) STRICT, WITHOUT ROWID;

CREATE TABLE utilisateurs (
  id TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'membre', 'client')),
  client_id TEXT REFERENCES clients (id) ON DELETE CASCADE,
  desactive_le INTEGER,
  cree_le INTEGER NOT NULL,
  -- Un compte client est toujours rattaché à un client, un compte d'agence jamais.
  CHECK ((role = 'client') = (client_id IS NOT NULL))
) STRICT;

CREATE TABLE cles_acces (
  id TEXT PRIMARY KEY,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  cle_publique TEXT NOT NULL,
  compteur INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  nom TEXT NOT NULL,
  synchronisee INTEGER NOT NULL DEFAULT 0,
  cree_le INTEGER NOT NULL,
  utilisee_le INTEGER
) STRICT;

CREATE INDEX cles_par_utilisateur ON cles_acces (utilisateur_id);

CREATE TABLE codes_secours (
  empreinte TEXT PRIMARY KEY,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  utilise_le INTEGER
) STRICT, WITHOUT ROWID;

CREATE TABLE sessions (
  empreinte TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  utilisateur_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  appareil TEXT NOT NULL,
  -- Ouverte avec un code de secours : elle ne permet que d'enregistrer une nouvelle clé d'accès.
  restreinte INTEGER NOT NULL DEFAULT 0,
  confirmee_le INTEGER NOT NULL,
  vue_le INTEGER NOT NULL,
  expire_le INTEGER NOT NULL,
  cree_le INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX sessions_par_utilisateur ON sessions (utilisateur_id);

-- Un défi signé par une clé d'accès ne sert qu'une fois.
CREATE TABLE defis_utilises (
  empreinte TEXT PRIMARY KEY,
  expire_le INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  empreinte TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'membre', 'client')),
  client_id TEXT REFERENCES clients (id) ON DELETE CASCADE,
  cree_par TEXT NOT NULL,
  -- Une invitation disparaît avec le compte qui l'a créée. NULL : créée depuis le compte Cloudflare.
  cree_par_id TEXT REFERENCES utilisateurs (id) ON DELETE CASCADE,
  cree_le INTEGER NOT NULL,
  expire_le INTEGER NOT NULL,
  utilisee_le INTEGER,
  CHECK ((role = 'client') = (client_id IS NOT NULL))
) STRICT;

CREATE TABLE partages (
  id TEXT PRIMARY KEY,
  empreinte TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  cree_par TEXT NOT NULL,
  -- Un lien de partage disparaît avec le compte qui l'a créé.
  cree_par_id TEXT NOT NULL REFERENCES utilisateurs (id) ON DELETE CASCADE,
  cree_le INTEGER NOT NULL,
  expire_le INTEGER NOT NULL,
  derniere_vue INTEGER
) STRICT;

CREATE INDEX partages_par_client ON partages (client_id);

CREATE TABLE journal (
  id INTEGER PRIMARY KEY,
  cree_le INTEGER NOT NULL,
  auteur TEXT NOT NULL,
  action TEXT NOT NULL,
  cible TEXT,
  origine TEXT
) STRICT;

CREATE TABLE reglages (
  cle TEXT PRIMARY KEY,
  valeur TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE vues (
  cle TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  contenu TEXT NOT NULL,
  cree_le INTEGER NOT NULL
) STRICT;

-- Seule l'application écrit dans le journal, et une ligne écrite ne se modifie pas.
CREATE TRIGGER journal_fige BEFORE UPDATE ON journal
BEGIN
  SELECT RAISE(ABORT, 'Le journal ne se modifie pas');
END;
