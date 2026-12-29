// L'application complète sur cet ordinateur, avec de faux moteurs : aucune clé API, aucun appel payant.
//   npm run essayer            données fictives déjà en place
//   npm run essayer -- --vide  installation neuve, comme au premier jour

import { createServer, type Server } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { CODE, demarrer, type Banc } from "../../tests/outils.ts";
import { moteursFictifs, semer } from "./semer.ts";

const DIST = fileURLToPath(new URL("../../dist", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};
/** Les deux adresses inscrites dans l'interface quand rien d'autre n'est demandé à scripts/construire.mjs. */
export const API_LOCALE = "http://localhost:8787";
export const PAGE_LOCALE = "http://localhost:8788/untold/";

/** Sert dist/ comme GitHub Pages : sous le nom du dépôt, sans en-tête de protection, et la page 404 pour le reste. */
function servirPages(): Server {
  const base = new URL(PAGE_LOCALE).pathname;
  return createServer((demande, reponse) => {
    const chemin = new URL(demande.url ?? "/", PAGE_LOCALE).pathname;
    const voulu = join(DIST, normalize(chemin === base ? "index.html" : chemin.slice(base.length)));
    const trouve = chemin.startsWith(base) && voulu.startsWith(DIST) && existsSync(voulu) && statSync(voulu).isFile();
    const fichier = trouve ? voulu : join(DIST, "404.html");
    reponse.writeHead(trouve ? 200 : 404, { "content-type": TYPES[extname(fichier)] ?? "application/octet-stream" }).end(readFileSync(fichier));
  });
}

/** Passe chaque requête au vrai Worker, qui tourne dans Miniflare. */
const servirApi = (banc: Banc): Server => createServer((demande, reponse) => {
  void (async () => {
    const morceaux: Buffer[] = [];
    for await (const m of demande) morceaux.push(m as Buffer);
    const recu = await banc.mf.dispatchFetch(new URL(demande.url ?? "/", API_LOCALE).href, {
      method: demande.method, redirect: "manual",
      headers: Object.fromEntries(Object.entries(demande.headers).filter(([n, v]) => typeof v === "string" && !["host", "connection", "content-length"].includes(n))) as Record<string, string>,
      ...(!["GET", "OPTIONS"].includes(demande.method!) && { body: Buffer.concat(morceaux) }),
    } as never);
    // Le corps d'abord : coupé en route, il doit encore pouvoir donner une erreur 500.
    const corps = Buffer.from(await recu.arrayBuffer());
    reponse.writeHead(recu.status, Object.fromEntries(recu.headers)).end(corps);
  })().catch((e: unknown) => { console.error(e); reponse.writeHead(500).end(); });
});

export async function servir(banc: Banc): Promise<() => Promise<void>> {
  const serveurs = [[servirPages(), PAGE_LOCALE], [servirApi(banc), API_LOCALE]] as const;
  for (const [serveur, adresse] of serveurs) await new Promise<void>((pret) => serveur.listen(Number(new URL(adresse).port), "127.0.0.1", pret));
  return async () => { for (const [serveur] of serveurs) { serveur.closeAllConnections(); serveur.close(); } await banc.fermer(); };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(DIST, "index.html"))) throw new Error("Lancez d'abord : npm run construire");
  const vide = process.argv.includes("--vide");
  console.log(vide ? "Préparation d'une installation neuve..." : "Préparation de neuf semaines de relevés fictifs, une vingtaine de secondes...");
  const banc = await demarrer({ commeEnLigne: true, variables: { TACHES_PAR_MOTEUR: "10", INTERFACE: PAGE_LOCALE } });
  let entree = `installation/${CODE}`;
  if (vide) banc.repondreAvec(moteursFictifs(() => 1));
  else {
    const { admin } = await semer(banc);
    entree = `invitation/${await admin.inviter("Vous", "admin")}`;
  }
  await servir(banc);
  setInterval(() => void banc.passer().catch(() => {}), 4000);
  console.log(`\nOuvrez ${PAGE_LOCALE}#/${entree}\nLes réponses et les entreprises sont inventées. Tout disparaît à l'arrêt (Ctrl+C).`);
}
