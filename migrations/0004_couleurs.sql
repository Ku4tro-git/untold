-- Couleur d'un concurrent suivi dans les graphiques, de 1 à 5. Elle lui reste tant qu'il est suivi :
-- d'un mois à l'autre, un rapport montre la même marque dans la même couleur.

ALTER TABLE marques ADD COLUMN couleur INTEGER CHECK (couleur BETWEEN 1 AND 5);

-- Les fiches déjà créées : les cinq premiers concurrents déclarés, dans l'ordre.
UPDATE marques SET couleur = (
  SELECT r.rang FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY client_id ORDER BY cree_le, id) AS rang FROM marques WHERE est_client = 0) r
  WHERE r.id = marques.id AND r.rang <= 5
) WHERE est_client = 0;

CREATE UNIQUE INDEX une_marque_par_couleur ON marques (client_id, couleur) WHERE couleur IS NOT NULL;
