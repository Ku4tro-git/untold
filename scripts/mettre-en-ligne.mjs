// Met l'application en ligne : la base et l'API chez Cloudflare, puis les pages, construites avec la
// bonne adresse dans dist/. GitHub lance ce script à chaque envoi dans le dépôt. Le relancer ne perd rien.
//
//   INTERFACE              adresse des pages. GitHub la donne ; à la main, INTERFACE=https://... npm run mettre-en-ligne
//   CLOUDFLARE_API_TOKEN   jeton limité à Workers et D1. À la main, "npx wrangler login" le remplace
//   CLOUDFLARE_ACCOUNT_ID  identifiant du compte Cloudflare
//   ADRESSE_API            facultatif : le domaine choisi pour l'API
//   HEBERGEMENT            facultatif : "cloudflare" pour y mettre aussi les pages, sans GitHub Pages
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lireListe, racine, Souci, wrangler } from "./cloudflare.mjs";

const surGitHub = process.env.GITHUB_ACTIONS === "true";
const etape = (texte) => console.log(`\n${texte}`);
const adresse = (texte, nom) => {
  const url = URL.canParse(texte) ? new URL(texte) : null;
  if (url?.protocol === "http:") throw new Souci(`${texte} n'est pas en HTTPS. Pour des pages chez GitHub, cochez Enforce HTTPS dans Settings, Pages, puis relancez.`);
  if (url?.protocol !== "https:") throw new Souci(`${nom} doit être une adresse complète, par exemple https://monagence.github.io/untold/`);
  return url;
};

async function preparerBase() {
  const bases = lireListe((await wrangler(["d1", "list", "--json"], { muet: true })).sortie);
  // L'emplacement ne se choisit qu'à la création.
  if (!bases.some((base) => base.name === "untold")) await wrangler(["d1", "create", "untold", "--jurisdiction", "eu", "--update-config=false"], { muet: true });
  await wrangler(["d1", "migrations", "apply", "untold", "--remote", "--force"]);
}

/** Envoie l'API et renvoie son adresse en workers.dev, notée par Wrangler dans un fichier. */
async function envoyer(...options) {
  const dossier = mkdtempSync(join(tmpdir(), "untold-"));
  try {
    const compteRendu = join(dossier, "envoi.json");
    await wrangler(["deploy", ...options], { env: { WRANGLER_OUTPUT_FILE_PATH: compteRendu } });
    return /https:\/\/[a-z0-9.-]+\.workers\.dev/.exec(readFileSync(compteRendu, "utf8"))?.[0] ?? null;
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

/** La clé maîtresse est tirée au hasard une seule fois, et personne ne la voit. Renvoie les secrets qui manquent encore. */
async function preparerSecrets() {
  // Si cette lecture échoue, tout s'arrête : deviner conduirait à remplacer une clé encore utilisée.
  const presents = new Set(lireListe((await wrangler(["secret", "list", "--format", "json"], { muet: true })).sortie).map((secret) => secret.name));
  if (!presents.has("SECRET_APPLICATION")) {
    await wrangler(["secret", "bulk"], { muet: true, entree: JSON.stringify({ SECRET_APPLICATION: randomBytes(64).toString("base64url") }) });
  }
  return ["CODE_INSTALLATION", "OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"].filter((nom) => !presents.has(nom));
}

function construire(api, page) {
  const { CLOUDFLARE_API_TOKEN: _, ...env } = process.env; // la construction n'a pas à connaître le jeton
  const { status } = spawnSync(process.execPath, [`${racine}scripts/construire.mjs`], { cwd: racine, stdio: "inherit", env: { ...env, API: api, INTERFACE: page } });
  if (status !== 0) throw new Souci("La construction des pages a échoué.");
}

function resumer(page, api, manquants) {
  const lignes = [
    "## Untold est en ligne", "", `Application : ${page}`, "", `API : ${api}`, "",
    ...(manquants.length === 0 ? ["Tous les secrets sont enregistrés chez Cloudflare."] : [
      `Il manque chez Cloudflare (Workers & Pages, untold, Settings, Variables and Secrets) : ${manquants.join(", ")}.`, "",
      "Un moteur sans clé n'est pas interrogé, les autres fonctionnent.",
    ]), "",
    `Premier compte administrateur : ${page}#/installation, avec le code enregistré dans CODE_INSTALLATION.`, "",
  ];
  console.log(`\n${lignes.join("\n")}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lignes.join("\n")}\n`);
}

try {
  const chezCloudflare = process.env.HEBERGEMENT === "cloudflare";
  const domaine = process.env.ADRESSE_API ? adresse(process.env.ADRESSE_API, "ADRESSE_API").origin : null;
  let page = null;
  if (!chezCloudflare) {
    if (!process.env.INTERFACE) throw new Souci("Précisez l'adresse des pages : INTERFACE=https://monagence.github.io/untold/ npm run mettre-en-ligne");
    page = adresse(process.env.INTERFACE, "INTERFACE").href.replace(/\/*$/, "/");
  } else if (domaine) page = `${domaine}/`;
  if (surGitHub && !(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID)) {
    throw new Souci("Il manque CLOUDFLARE_API_TOKEN ou CLOUDFLARE_ACCOUNT_ID. Ajoutez-les dans ce dépôt : Settings, Environments, cloudflare, Add environment secret.");
  }

  etape("1. Base de données, dans l'Union européenne");
  await preparerBase();

  etape("2. API chez Cloudflare");
  let api = domaine;
  if (page && chezCloudflare) construire(api, page);
  const pages = chezCloudflare && page ? ["--assets", "dist"] : [];
  const trouvee = await envoyer(...(page ? ["--var", `INTERFACE:${page}`] : []), ...pages);
  api ??= trouvee;
  if (!api) throw new Souci("L'API est en ligne, mais sans adresse en workers.dev. Donnez son domaine dans la variable ADRESSE_API, puis relancez.");
  const manquants = await preparerSecrets();

  etape("3. Pages");
  if (page && !chezCloudflare) construire(api, page);
  if (!page) {
    // Les pages vont à l'adresse que Cloudflare vient de donner : un second envoi les ajoute.
    page = `${api}/`;
    construire(api, page);
    await envoyer("--var", `INTERFACE:${page}`, "--assets", "dist");
  }
  resumer(page, api, manquants);
} catch (erreur) {
  if (!(erreur instanceof Souci)) throw erreur;
  console.error(surGitHub ? `\n::error title=Mise en ligne arrêtée::${erreur.message}` : `\n${erreur.message}`);
  process.exit(1);
}
