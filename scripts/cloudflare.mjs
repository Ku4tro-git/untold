// Petites fonctions pour parler à Cloudflare par l'outil officiel, Wrangler.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const racine = fileURLToPath(new URL("..", import.meta.url));
const outil = process.env.UNTOLD_WRANGLER ?? `${racine}node_modules/wrangler/bin/wrangler.js`;

/** Échec dont la cause est comprise : son message dit quoi faire. */
export class Souci extends Error {}

/** Pannes fréquentes, reconnues dans ce que dit Wrangler. */
const CAUSES = [
  [/workers\/onboarding/, "Votre compte Cloudflare n'a pas encore d'adresse en workers.dev. Ouvrez une fois la page Workers & Pages dans Cloudflare, puis relancez."],
  [/Authentication error|Invalid API Token|Unable to authenticate|code: 10000|code: 9109/i, "Cloudflare refuse le jeton. Vérifiez CLOUDFLARE_API_TOKEN et CLOUDFLARE_ACCOUNT_ID, et que le jeton a les droits Workers Scripts et D1 en modification."],
];

/**
 * Lance Wrangler. `entree` passe par l'entrée standard : un secret n'apparaît ni dans la liste des
 * processus, ni dans le journal de GitHub, qui est public quand le dépôt l'est.
 */
export function wrangler(arguments_, { entree, muet = false, tolerer = false, env = {} } = {}) {
  return new Promise((reussir, echouer) => {
    const enfant = spawn(process.execPath, [outil, ...arguments_], {
      cwd: racine, stdio: [entree === undefined ? "inherit" : "pipe", "pipe", "pipe"],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true", ...env },
    });
    let sortie = "";
    let plainte = "";
    enfant.stdout.on("data", (m) => { sortie += m; if (!muet) process.stdout.write(m); });
    enfant.stderr.on("data", (m) => { plainte += m; if (!muet) process.stderr.write(m); });
    enfant.on("error", echouer);
    enfant.on("close", (code) => {
      if (code === 0 || tolerer) return reussir({ code, sortie });
      // Une commande silencieuse doit quand même dire pourquoi elle a échoué.
      if (muet) console.error(`${sortie}\n${plainte}`.trim());
      const cause = CAUSES.find(([motif]) => motif.test(sortie + plainte))?.[1];
      echouer(new Souci(cause ?? `La commande "wrangler ${arguments_.join(" ").split(" --")[0]}" s'est arrêtée (code ${code}).`));
    });
    if (entree !== undefined) enfant.stdin.end(entree);
  });
}

/** Extrait la liste JSON d'une sortie de Wrangler, qui peut commencer par un avertissement. */
export function lireListe(sortie) {
  const trouvee = /\[\s*(\{[\s\S]*\}\s*)?\]/.exec(sortie);
  if (!trouvee) throw new Souci("Réponse de Wrangler illisible.");
  return JSON.parse(trouvee[0]);
}
