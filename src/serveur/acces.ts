// Demande au site d'un client ce qu'il laisse lire aux robots des moteurs. Le Worker n'ouvre que robots.txt et
// llms.txt, en HTTPS, sur un domaine déclaré dans la fiche : personne ne lui fait appeler une autre adresse.

import { lireRobots, peutLire, reglesDe, ROBOTS } from "../commun/robots.ts";
import type { ControleAcces } from "../commun/types.ts";
import { appartientA } from "../commun/urls.ts";

const DELAI = 8_000;
/** 500 Kio : ce qu'un robot doit lire au moins, d'après la RFC 9309. Google s'arrête au même endroit. */
const TAILLE_MAX = 512_000;
/** Une page que personne n'a nommée dans le fichier : elle dit si l'intérieur du site est ouvert. */
const PAGE_QUELCONQUE = "/untold-page-interieure";
const REDIRECTIONS_MAX = 3;

type Recu = { statut: number | null; texte: string; vers: string | null };
const RIEN: Recu = { statut: null, texte: "", vers: null };

/** Lit au plus `TAILLE_MAX` octets, puis coupe : un fichier sans fin ne retient pas le Worker. */
async function lireDebut(reponse: Response): Promise<string> {
  if (!reponse.body) return "";
  const lecteur = reponse.body.getReader();
  const decodeur = new TextDecoder();
  let texte = "";
  let lus = 0;
  while (lus < TAILLE_MAX) {
    const { done, value } = await lecteur.read();
    if (done) return texte + decodeur.decode();
    lus += value.byteLength;
    texte += decodeur.decode(value, { stream: true });
  }
  await lecteur.cancel().catch(() => undefined);
  // La dernière ligne est coupée au hasard : "Disallow: /prive" ne doit pas se lire "Disallow: /".
  return texte.slice(0, Math.max(texte.lastIndexOf("\n"), 0));
}

/** Suit les redirections une par une : elles ne peuvent mener qu'au même domaine, toujours en HTTPS et sur le port habituel. */
async function ouvrir(domaine: string, chemin: string): Promise<Recu> {
  let adresse = new URL(`https://${domaine}${chemin}`);
  try {
    for (let i = 0; i <= REDIRECTIONS_MAX; i++) {
      const reponse = await fetch(adresse.href, {
        redirect: "manual", signal: AbortSignal.timeout(DELAI),
        headers: { "user-agent": "Untold/1.0 (verification de robots.txt)", accept: "text/plain, */*;q=0.1" },
      });
      const suite = reponse.status >= 300 && reponse.status < 400 ? reponse.headers.get("location") : null;
      if (suite === null) return { statut: reponse.status, texte: reponse.status === 200 ? await lireDebut(reponse) : "", vers: null };
      if (!URL.canParse(suite, adresse.href)) return RIEN;
      const suivante = new URL(suite, adresse.href);
      const hote = suivante.hostname.toLowerCase();
      const permise = suivante.protocol === "https:" && suivante.port === "" && !suivante.username && !suivante.password && appartientA(hote, domaine);
      if (!permise) return appartientA(hote, domaine) ? RIEN : { ...RIEN, vers: hote.replace(/^www\./, "").slice(0, 253) || null };
      adresse = suivante;
    }
    return RIEN;
  } catch {
    return RIEN;
  }
}

/** Une page d'erreur en HTML servie à la place du fichier ne contient aucune règle. Seul le contenu compte : des sites servent de vraies règles avec l'étiquette text/html. */
const estHtml = ({ texte }: Recu): boolean => texte.trimStart().startsWith("<");

export async function controlerAcces(domaine: string, maintenant: number): Promise<ControleAcces> {
  const [robots, llms] = await Promise.all([ouvrir(domaine, "/robots.txt"), ouvrir(domaine, "/llms.txt")]);
  const { statut } = robots;
  const absent = statut !== null && ((statut >= 400 && statut < 500 && statut !== 429) || (statut === 200 && estHtml(robots)));
  const etat: ControleAcces["robots"] = absent ? "absent" : statut === 200 ? "lu" : robots.vers ? "ailleurs" : "illisible";
  const lus = lireRobots(etat === "lu" ? robots.texte : "");
  return {
    domaine, date: maintenant, robots: etat, statut, vers: robots.vers,
    regles: etat === "illisible" || etat === "ailleurs" ? [] : ROBOTS.map(({ nom }) => {
      const { nomme, regles } = reglesDe(lus, nom);
      return { robot: nom, permis: peutLire(lus, nom, PAGE_QUELCONQUE), accueil: peutLire(lus, nom, "/"), nomme, interdits: regles.filter((r) => !r.permet).length };
    }),
    plans: lus.plans, llms: llms.statut === 200 && !estHtml(llms) && llms.texte.trim() !== "",
  };
}
