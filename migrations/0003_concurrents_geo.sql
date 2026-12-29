-- Marques que les moteurs nomment d'eux-mêmes, déclarées ou non dans la fiche du client.

CREATE TABLE concurrents_geo (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  -- Forme commune aux écritures d'un même nom : sans accents, majuscules, tirets ni forme juridique.
  cle TEXT NOT NULL,
  nom TEXT NOT NULL,
  -- 1 : ce nom n'est pas un concurrent (réseau social, label, mot courant). Il ne compte plus nulle part.
  ecarte INTEGER NOT NULL DEFAULT 0 CHECK (ecarte IN (0, 1)),
  cree_le INTEGER NOT NULL,
  UNIQUE (client_id, cle)
) STRICT;

-- Marques vues dans chaque réponse, avec leur position : [{"k": cle, "n": nom, "p": position}].
-- La colonne noms, qu'elle remplace, n'est plus ni lue ni écrite.
ALTER TABLE reponses ADD COLUMN geo TEXT NOT NULL DEFAULT '[]';

-- 1 tant que les noms des dernières réponses n'ont pas été triés.
ALTER TABLE clients ADD COLUMN a_trier INTEGER NOT NULL DEFAULT 0 CHECK (a_trier IN (0, 1));
CREATE INDEX clients_a_trier ON clients (a_trier) WHERE a_trier = 1;

-- Les quelques réponses recopiées à la main se retrouvent sans relire toutes les autres.
CREATE INDEX reponses_de_l_application ON reponses (client_id, cree_le) WHERE origine = 'application';

-- L'historique déjà en base est relu en entier, sans nouvel appel payant.
UPDATE clients SET version_marques = version_marques + 1, version_donnees = version_donnees + 1, a_relire = 1
  WHERE EXISTS (SELECT 1 FROM reponses p WHERE p.client_id = clients.id);
