-- Search Console et Google Analytics, en lecture seule. Le numéro 0020 laisse la place à d'autres migrations écrites en même temps.

-- Une seule connexion pour toute l'application : le compte Google d'un administrateur, qui voit les propriétés de ses clients.
CREATE TABLE google_connexion (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- Jeton de Google chiffré avec une clé dérivée de SECRET_APPLICATION, que la base ne contient pas.
  jeton TEXT NOT NULL,
  par TEXT NOT NULL,
  gsc INTEGER NOT NULL CHECK (gsc IN (0, 1)),
  ga4 INTEGER NOT NULL CHECK (ga4 IN (0, 1)),
  cree_le INTEGER NOT NULL,
  -- Rempli quand Google refuse le jeton : il faut relier le compte à nouveau.
  rompue_le INTEGER
) STRICT;

-- Les propriétés choisies pour chaque site.
CREATE TABLE google_liens (
  client_id TEXT PRIMARY KEY REFERENCES clients (id) ON DELETE CASCADE,
  gsc_site TEXT,
  ga4_propriete TEXT,
  ga4_nom TEXT,
  modifie_le INTEGER NOT NULL
) STRICT;

-- Dernière lecture de chaque source, réduite à des totaux. Elle ressert pendant douze heures, ou quand Google ne répond pas.
CREATE TABLE google_vues (
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('gsc', 'ga4')),
  jours INTEGER NOT NULL,
  contenu TEXT NOT NULL,
  lu_le INTEGER NOT NULL,
  PRIMARY KEY (client_id, source, jours)
) STRICT, WITHOUT ROWID;
