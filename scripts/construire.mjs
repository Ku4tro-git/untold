// Construit l'interface dans dist/. Aucun outil de plus que esbuild, déjà livré avec Wrangler.
//   API        origine de l'API, par exemple https://untold.monagence.workers.dev
//   INTERFACE  adresse où le dossier sera servi, par exemple https://monagence.github.io/untold/
import { build, context } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const racine = fileURLToPath(new URL("..", import.meta.url));
const source = `${racine}src/interface`;
const sortie = `${racine}dist`;
const surveiller = process.argv.includes("--surveiller");

/** Origine de l'API et adresse de l'interface. Sans réglage, celles de l'essai sur cet ordinateur. */
function lireAdresses({ API = "http://localhost:8787", INTERFACE = "http://localhost:8788/untold/" }) {
  const api = new URL(API).origin;
  const page = new URL(INTERFACE);
  page.search = page.hash = "";
  if (!page.pathname.endsWith("/")) page.pathname += "/";
  return { api, page: page.href };
}
const { api, page } = lireAdresses(process.env);
const enLigne = page.startsWith("https:");

/**
 * Ce que la page a le droit de charger et d'appeler : ses propres fichiers et l'API, rien d'autre.
 * GitHub Pages ne permet pas de poser des en-têtes, la politique est donc écrite dans la page.
 */
const politique = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:", `connect-src ${api}`, "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'", "require-trusted-types-for 'script'", "trusted-types 'none'", ...(enLigne ? ["upgrade-insecure-requests"] : []),
].join("; ");

/** Quand Cloudflare sert aussi les pages, il lit ce fichier et ajoute les protections que GitHub Pages ne propose pas. */
const entetes = `/*
  Content-Security-Policy: ${politique}; frame-ancestors 'none'
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), geolocation=(), microphone=(), payment=(), usb=(), publickey-credentials-create=(self), publickey-credentials-get=(self), clipboard-write=(self)
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  X-Robots-Tag: noindex, nofollow

/fichiers/*
  Cache-Control: public, max-age=31536000, immutable
`;

const options = {
  absWorkingDir: racine,
  entryPoints: { application: `${source}/main.tsx`, theme: `${source}/theme-initial.ts`, style: `${source}/style.css` },
  bundle: true, minify: !surveiller, format: "esm", target: ["es2022", "chrome111", "safari16.4", "firefox121"],
  jsx: "automatic", jsxImportSource: "preact", loader: { ".woff2": "file" },
  outdir: `${sortie}/fichiers`, entryNames: "[name]-[hash]", assetNames: "[name]-[hash]",
  define: { __DEMO__: "false", __API__: JSON.stringify(api), __PAGE__: JSON.stringify(page) }, metafile: true, legalComments: "none", logLevel: "info",
};

/** Écrit les pages avec les noms de fichiers du moment, qui changent avec leur contenu. */
function ecrirePages(metafile) {
  const noms = Object.keys(metafile.outputs).map((f) => f.split("/").pop());
  const trouver = (debut) => noms.find((f) => f.startsWith(debut));
  const theme = (base) => `<script src="${base}fichiers/${trouver("theme-")}"></script>`;
  const style = (base) => `<link rel="stylesheet" href="${base}fichiers/${trouver("style-")}">`;
  const remplir = (nom, fichiers) => writeFileSync(`${sortie}/${nom}`, readFileSync(`${source}/${nom}`, "utf8")
    // L'image de partage demande une adresse complète, et la page 404 un chemin qui part de la racine du site.
    .replaceAll("ADRESSE/", page).replaceAll("RACINE/", racineDuSite)
    .replace("<!-- POLITIQUE -->", `<meta http-equiv="Content-Security-Policy" content="${politique}">`)
    .replace("<!-- FICHIERS -->", fichiers.join("\n  ")));
  const racineDuSite = new URL(page).pathname;
  remplir("index.html", [
    theme("./"), `<link rel="preload" href="./fichiers/${noms.find((f) => /^google-sans-text-latin-[A-Z0-9]+\.woff2$/.test(f))}" as="font" type="font/woff2" crossorigin>`,
    style("./"), `<script type="module" src="./fichiers/${trouver("application-")}"></script>`,
  ]);
  remplir("404.html", [theme(racineDuSite), style(racineDuSite)]);
}

rmSync(sortie, { recursive: true, force: true });
mkdirSync(sortie, { recursive: true });
cpSync(`${source}/public`, sortie, { recursive: true });
writeFileSync(`${sortie}/_headers`, entetes);

if (surveiller) {
  const suivi = await context({ ...options, plugins: [{ name: "page", setup: (b) => b.onEnd((r) => { if (r.metafile) ecrirePages(r.metafile); }) }] });
  await suivi.watch();
} else {
  ecrirePages((await build(options)).metafile);
}
