-- Le ton d'une réponse envers la marque du client, lu par un modèle au tarif le plus bas, plusieurs réponses par appel.
-- NULL : pas encore lu. `ton_mots` : les quelques mots de la réponse qui portent l'avis. `ton_phrase` : celle du reproche.
ALTER TABLE reponses ADD COLUMN ton TEXT CHECK (ton IN ('positif', 'neutre', 'reserve', 'negatif'));
ALTER TABLE reponses ADD COLUMN ton_motif TEXT;
ALTER TABLE reponses ADD COLUMN ton_mots TEXT;
ALTER TABLE reponses ADD COLUMN ton_phrase TEXT;
-- Lectures commencées. Après deux essais, la réponse est laissée de côté et ne coûte plus rien.
ALTER TABLE reponses ADD COLUMN ton_essais INTEGER NOT NULL DEFAULT 0;
-- Les réponses de Gemini appuyées sur la recherche de Google n'y entrent pas : ses conditions interdisent de les analyser.
CREATE INDEX reponses_sans_ton ON reponses (client_id, cree_le)
  WHERE nomme = 1 AND ton IS NULL AND ton_essais < 2 AND texte IS NOT NULL AND origine = 'api' AND NOT (moteur = 'gemini' AND recherche = 1);

-- Ce que le site du client dit de lui-même : la seule référence pour juger une affirmation. Rien n'est saisi à la main.
CREATE TABLE pages_site (
  client_id TEXT PRIMARY KEY REFERENCES clients (id) ON DELETE CASCADE,
  domaine TEXT NOT NULL,
  contenu TEXT NOT NULL,
  lu_le INTEGER NOT NULL
) STRICT;

-- Les phrases vérifiables des réponses. Une même phrase ne se vérifie qu'une fois, quel que soit le nombre de réponses.
CREATE TABLE affirmations (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  cle TEXT NOT NULL,
  phrase TEXT NOT NULL,
  -- NULL : pas encore vérifiée. "contredite" ne s'écrit qu'avec le passage du site qui le prouve.
  verdict TEXT CHECK (verdict IN ('contredite', 'ras')),
  preuve TEXT,
  url TEXT,
  essais INTEGER NOT NULL DEFAULT 0,
  ecartee_le INTEGER,
  UNIQUE (client_id, cle),
  CHECK ((verdict IS 'contredite') = (preuve IS NOT NULL AND url IS NOT NULL))
) STRICT;
CREATE INDEX affirmations_a_verifier ON affirmations (client_id) WHERE verdict IS NULL AND essais < 2;
CREATE TABLE affirmations_reponses (
  affirmation_id TEXT NOT NULL REFERENCES affirmations (id) ON DELETE CASCADE,
  reponse_id TEXT NOT NULL REFERENCES reponses (id) ON DELETE CASCADE,
  PRIMARY KEY (affirmation_id, reponse_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX affirmations_par_reponse ON affirmations_reponses (reponse_id);

-- Ce que l'agence fait d'une recommandation. La recommandation elle-même se recalcule à chaque relevé.
CREATE TABLE plan_actions (
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  cle TEXT NOT NULL,
  statut TEXT NOT NULL CHECK (statut IN ('a_faire', 'en_cours', 'faite', 'ecartee')),
  responsable_id TEXT REFERENCES utilisateurs (id) ON DELETE SET NULL,
  echeance INTEGER,
  -- Rangs des étapes cochées, en JSON.
  etapes TEXT NOT NULL DEFAULT '[]',
  note TEXT,
  par TEXT,
  le INTEGER NOT NULL,
  PRIMARY KEY (client_id, cle)
) STRICT, WITHOUT ROWID;
-- Chaque action terminée, pour la retrouver sur la courbe même si elle est reprise plus tard.
CREATE TABLE plan_faites (
  client_id TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  cle TEXT NOT NULL,
  le INTEGER NOT NULL,
  par TEXT,
  PRIMARY KEY (client_id, cle, le)
) STRICT, WITHOUT ROWID;
