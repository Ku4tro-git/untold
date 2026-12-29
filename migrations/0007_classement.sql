-- Une réponse par question et par moteur, au lieu de trois : le nombre d'appels payants est divisé par trois.
-- SQLite ne change pas la valeur par défaut d'une colonne : la création d'un site écrit 1 elle-même.
-- Un site réglé à la main sur un autre nombre que 3 garde le sien.
UPDATE clients SET repetitions = 1 WHERE repetitions = 3;

-- Les questions sans catégorie sont rangées en grandes familles par le passage de chaque minute.
ALTER TABLE clients ADD COLUMN a_classer INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clients ADD COLUMN essais_classement INTEGER NOT NULL DEFAULT 0;
CREATE INDEX clients_a_classer ON clients (id) WHERE a_classer = 1;
UPDATE clients SET a_classer = 1 WHERE EXISTS (SELECT 1 FROM questions q WHERE q.client_id = clients.id AND q.theme IS NULL);
