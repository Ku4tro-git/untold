-- Connexion par adresse e-mail et mot de passe, sessions liées au navigateur qui les a ouvertes.

ALTER TABLE utilisateurs ADD COLUMN email TEXT;
-- Sel du calcul fait dans le navigateur, et empreinte de son résultat. NULL : ce compte n'a pas de mot de passe.
ALTER TABLE utilisateurs ADD COLUMN sel TEXT;
ALTER TABLE utilisateurs ADD COLUMN verif TEXT;
ALTER TABLE utilisateurs ADD COLUMN vu_le INTEGER;
CREATE UNIQUE INDEX un_compte_par_adresse ON utilisateurs (email) WHERE email IS NOT NULL;

-- Empreinte de la clé que le navigateur garde pour lui. Sans elle, le jeton de session ne vaut rien.
ALTER TABLE sessions ADD COLUMN cle TEXT NOT NULL DEFAULT '';
DELETE FROM sessions;

-- Renseigné : le lien ne crée pas de compte, il donne un nouveau mot de passe à celui-ci.
ALTER TABLE invitations ADD COLUMN utilisateur_id TEXT REFERENCES utilisateurs (id) ON DELETE CASCADE;

-- Compte les essais de mot de passe sur une durée glissante.
CREATE TABLE essais (
  cle TEXT PRIMARY KEY,
  nombre INTEGER NOT NULL,
  fin INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Un code d'installation ne crée qu'un compte. En changer dans Cloudflare en crée un autre.
CREATE TABLE codes_installation (
  empreinte TEXT PRIMARY KEY,
  utilise_le INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
