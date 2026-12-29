// Le script que GitHub lance à chaque envoi, joué jusqu'au bout dans une copie du projet, avec un faux Wrangler.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const RACINE = fileURLToPath(new URL("..", import.meta.url));
const PAGES = "https://monagence.github.io/untold";
const API = "https://untold.monagence.workers.dev";

/** Garde dans un fichier l'état du faux compte Cloudflare et la trace de chaque commande reçue. */
const FAUX_WRANGLER = `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const fichier = process.env.FAUX_ETAT, etat = JSON.parse(readFileSync(fichier, "utf8")), a = process.argv.slice(2), commande = a[0] === "deploy" ? "deploy" : a.slice(0, 2).join(" ");
let entree = ""; if (commande === "secret bulk") for await (const m of process.stdin) entree += m;
etat.commandes.push(a.join(" "));
const panne = etat.pannes[commande];
if (panne) console.error(panne);
// Comme le vrai : ni tables ni envoi tant que la base n'existe pas.
if (["d1 migrations", "deploy"].includes(commande) && !etat.base) { console.error("Base inconnue"); process.exit(1); }
if (!panne) {
  if (commande === "d1 list") console.log('[ATTENTION] avertissement\\n' + JSON.stringify([{ uuid: "1", name: "autre" }, ...(etat.base ? [{ uuid: "2", name: "untold" }] : [])]));
  if (commande === "d1 create") etat.base = true;
  if (commande === "deploy") {
    etat.envois.push({ var: a.includes("--var") ? a[a.indexOf("--var") + 1] : null, pages: a.includes("--assets") ? existsSync("dist/index.html") && readFileSync("dist/index.html", "utf8") : null });
    writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH, JSON.stringify({ type: "deploy", targets: etat.sansAdresse ? [] : ["${API}"] }) + "\\n");
  }
  if (commande === "secret list") console.log(JSON.stringify(Object.keys(etat.secrets).map((name) => ({ name, type: "secret_text" }))));
  if (commande === "secret bulk") Object.assign(etat.secrets, JSON.parse(entree));
}
writeFileSync(fichier, JSON.stringify(etat));
process.exit(panne ? 1 : 0);
`;

type Etat = { commandes: string[]; pannes: Record<string, string>; base: boolean; sansAdresse: boolean; secrets: Record<string, string>; envois: Array<{ var: string | null; pages: string | null }> };

function preparer(t: TestContext) {
  const dossier = mkdtempSync(join(tmpdir(), "untold-essai-"));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  for (const nom of ["scripts", "src", "wrangler.jsonc", "package.json"]) cpSync(join(RACINE, nom), join(dossier, nom), { recursive: true });
  symlinkSync(join(RACINE, "node_modules"), join(dossier, "node_modules"), "junction");
  writeFileSync(join(dossier, "faux.mjs"), FAUX_WRANGLER);
  const etat = join(dossier, "etat.json");
  const lire = (): Etat => JSON.parse(readFileSync(etat, "utf8"));
  writeFileSync(etat, JSON.stringify({ commandes: [], pannes: {}, base: false, sansAdresse: false, secrets: {}, envois: [] } satisfies Etat));
  return {
    lire, ecrire: (e: Partial<Etat>): void => writeFileSync(etat, JSON.stringify({ ...lire(), ...e })),
    fichier: (nom: string): string => (existsSync(join(dossier, nom)) ? readFileSync(join(dossier, nom), "utf8") : ""),
    lancer: (env: Record<string, string> = {}): Promise<{ code: number | null; sortie: string }> => new Promise((fin) => {
      const { GITHUB_ACTIONS: _, ADRESSE_API: _a, HEBERGEMENT: _h, INTERFACE: _i, ...propre } = process.env;
      const enfant = spawn(process.execPath, [join(dossier, "scripts/mettre-en-ligne.mjs")], {
        env: {
          ...propre, UNTOLD_WRANGLER: join(dossier, "faux.mjs"), FAUX_ETAT: etat, GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: join(dossier, "resume.md"),
          CLOUDFLARE_API_TOKEN: "jeton-tres-secret", CLOUDFLARE_ACCOUNT_ID: "compte", INTERFACE: PAGES, ...env,
        },
      });
      let sortie = "";
      for (const flux of [enfant.stdout, enfant.stderr]) flux.on("data", (m) => { sortie += m; });
      enfant.on("close", (code) => fin({ code, sortie }));
    }),
  };
}

describe("Mise en ligne depuis GitHub", () => {
  it("crée la base en Europe, envoie l'API, construit les pages, et ne montre aucun secret", async (t) => {
    const e = preparer(t);
    const { code, sortie } = await e.lancer();
    assert.equal(code, 0, sortie);
    const { secrets, commandes, envois } = e.lire();
    assert.ok(commandes.includes("d1 create untold --jurisdiction eu --update-config=false"), commandes.join("\n"));
    assert.deepEqual(envois, [{ var: `INTERFACE:${PAGES}/`, pages: null }]);
    assert.deepEqual(Object.keys(secrets), ["SECRET_APPLICATION"]);
    assert.ok(secrets.SECRET_APPLICATION!.length >= 64);
    const tout = sortie + commandes.join() + e.fichier("resume.md") + e.fichier("dist/index.html");
    assert.ok(!tout.includes(secrets.SECRET_APPLICATION!) && !tout.includes("jeton-tres-secret"));
    assert.match(e.fichier("dist/index.html"), new RegExp(`connect-src ${API};`));
    assert.match(e.fichier("dist/index.html"), new RegExp(`content="${PAGES}/partage.png"`));
    assert.match(e.fichier("dist/404.html"), /href="\/untold\/"/);
    assert.match(e.fichier("resume.md"), /CODE_INSTALLATION, OPENAI_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY/);
    assert.ok(e.fichier("resume.md").includes(`${PAGES}/#/installation`));
  });

  it("garde la base et la clé maîtresse aux envois suivants", async (t) => {
    const e = preparer(t);
    await e.lancer();
    const avant = e.lire().secrets.SECRET_APPLICATION;
    e.ecrire({ commandes: [], secrets: { ...e.lire().secrets, CODE_INSTALLATION: "x", OPENAI_API_KEY: "x", GEMINI_API_KEY: "x", ANTHROPIC_API_KEY: "x" } });
    const { code, sortie } = await e.lancer();
    assert.equal(code, 0, sortie);
    assert.equal(e.lire().secrets.SECRET_APPLICATION, avant);
    assert.ok(!e.lire().commandes.some((c) => /^(d1 create|secret bulk)/.test(c)));
    assert.match(sortie, /Tous les secrets sont enregistrés/);
  });

  it("s'arrête sans rien remplacer quand Cloudflare ne répond pas, et dit pourquoi", async (t) => {
    const e = preparer(t);
    await e.lancer();
    const avant = e.lire().secrets;
    for (const [commande, panne, attendu] of [
      ["secret list", "Panne simulée", /secret list" s'est arrêtée/], ["deploy", "Panne simulée", /s'est arrêtée/],
      ["d1 list", "Authentication error [code: 10000]", /Cloudflare refuse le jeton/],
      ["deploy", "register a workers.dev subdomain here: https://dash.cloudflare.com/x/workers/onboarding", /Ouvrez une fois la page Workers & Pages/],
    ] as const) {
      e.ecrire({ pannes: { [commande]: panne } });
      const { code, sortie } = await e.lancer();
      assert.equal(code, 1, sortie);
      assert.match(sortie, /::error title=Mise en ligne arrêtée::/);
      assert.match(sortie, attendu);
      assert.ok(sortie.includes(panne), "le message de Cloudflare reste lisible");
      assert.deepEqual(e.lire().secrets, avant, commande);
    }
  });

  it("explique ce qui manque avant de toucher à quoi que ce soit", async (t) => {
    const e = preparer(t);
    for (const [env, attendu] of [
      [{ CLOUDFLARE_API_TOKEN: "" }, /Il manque CLOUDFLARE_API_TOKEN ou CLOUDFLARE_ACCOUNT_ID/], [{ INTERFACE: "" }, /Précisez l'adresse des pages/],
      [{ INTERFACE: "http://monagence.fr" }, /cochez Enforce HTTPS/], [{ INTERFACE: "monagence.fr" }, /INTERFACE doit être une adresse complète/], [{ ADRESSE_API: "api.monagence.fr" }, /ADRESSE_API doit être une adresse complète/],
    ] as Array<[Record<string, string>, RegExp]>) {
      const { code, sortie } = await e.lancer(env);
      assert.equal(code, 1, sortie);
      assert.match(sortie, attendu);
    }
    assert.deepEqual(e.lire().commandes, []);
  });

  it("emploie votre domaine pour l'API quand il est donné", async (t) => {
    const e = preparer(t);
    e.ecrire({ sansAdresse: true });
    const sans = await e.lancer();
    assert.equal(sans.code, 1);
    assert.match(sans.sortie, /Donnez son domaine dans la variable ADRESSE_API/);
    const { code, sortie } = await e.lancer({ ADRESSE_API: "https://api.monagence.fr/", INTERFACE: "https://geo.monagence.fr" });
    assert.equal(code, 0, sortie);
    assert.match(e.fichier("dist/index.html"), /connect-src https:\/\/api\.monagence\.fr;/);
    assert.match(e.fichier("dist/404.html"), /href="\/"/);
    assert.equal(e.lire().envois.at(-1)!.var, "INTERFACE:https://geo.monagence.fr/");
  });

  it("peut aussi servir les pages depuis Cloudflare, sans GitHub Pages", async (t) => {
    const e = preparer(t);
    const premier = await e.lancer({ HEBERGEMENT: "cloudflare", INTERFACE: "" });
    assert.equal(premier.code, 0, premier.sortie);
    const [api, avecPages] = e.lire().envois;
    assert.deepEqual([api, avecPages!.var], [{ var: null, pages: null }, `INTERFACE:${API}/`]);
    assert.match(avecPages!.pages!, new RegExp(`connect-src ${API};`));
    e.ecrire({ envois: [] });
    const second = await e.lancer({ HEBERGEMENT: "cloudflare", INTERFACE: "", ADRESSE_API: "https://geo.monagence.fr" });
    assert.equal(second.code, 0, second.sortie);
    assert.equal(e.lire().envois.length, 1, "avec un domaine connu, un seul envoi suffit");
    assert.equal(e.lire().envois[0]!.var, "INTERFACE:https://geo.monagence.fr/");
    assert.match(e.lire().envois[0]!.pages!, /connect-src https:\/\/geo\.monagence\.fr;/);
  });
});
