-- Un projet réunit un ou plusieurs sites. Chaque ligne de "clients" est un site suivi, avec sa marque, ses questions
-- et ses concurrents. Un client déjà créé devient un projet d'un seul site, qui garde son identifiant.

CREATE TABLE projets (
  id TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  cree_le INTEGER NOT NULL
) STRICT;

INSERT INTO projets (id, nom, cree_le) SELECT id, nom, cree_le FROM clients;

ALTER TABLE clients ADD COLUMN projet_id TEXT REFERENCES projets (id);
UPDATE clients SET projet_id = id;
CREATE INDEX clients_par_projet ON clients (projet_id);

-- Ce que le site laisse lire aux robots des trois moteurs, tel que la dernière vérification l'a trouvé.
CREATE TABLE acces_robots (
  client_id TEXT PRIMARY KEY REFERENCES clients (id) ON DELETE CASCADE,
  contenu TEXT NOT NULL,
  verifie_le INTEGER NOT NULL
) STRICT;
