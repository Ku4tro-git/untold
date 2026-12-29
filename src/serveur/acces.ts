// Demande au site d'un client ce qu'il laisse lire aux robots des moteurs, et ce qu'il écrit de lui-même. Le Worker n'ouvre
// que robots.txt, llms.txt, l'accueil et quelques pages liées, en HTTPS, sur un domaine déclaré dans la fiche : personne ne
// lui fait appeler une autre adresse.

import { choisirPages, lirePassages, type PageLue } from "../commun/affirmations.ts";
import { lireRobots, peutLire, reglesDe, ROBOTS } from "../commun/robots.ts";
import type { ControleAcces } from "../commun/types.ts";
import { appartientA } from "../commun/urls.ts";

const DELAI = 8_000;
/** 500 Kio : ce qu'un robot doit lire au moins, d'après la RFC 9309. Google s'arrête au même endroit. */
const TAILLE_MAX = 512_000;
/** Une page que personne n'a nommée dans le fichier : elle dit si l'intérieur du site est ouvert. */
const PAGE_QUELCONQUE = "/untold-page-interieure";
const REDIRECTIONS_MAX = 3;

type Recu = { statut: number | null; texte: string; vers: string | null; adresse?: string };
const RIEN: Recu = { statut: null, texte: "", vers: null };
type Genre = { agent: string; accept: string; max: number };
const FICHIER: Genre = { agent: "verification de robots.txt", accept: "text/plain, */*;q=0.1", max: TAILLE_MAX };
/** Une page se découpe à la main, dans les dix millisecondes de calcul permises : elle est lue moins loin qu'un fichier de règles. */
const PAGE: Genre = { agent: "lecture du site d'un client", accept: "text/html", max: 160_000 };

/** Lit au plus `max` octets, puis coupe : un fichier sans fin ne retient pas le Worker. */
async function lireDebut(reponse: Response, max: number): Promise<string> {
  if (!reponse.body) return "";
  const lecteur = reponse.body.getReader();
  const decodeur = new TextDecoder();
  let texte = "";
  let lus = 0;
  while (lus < max) {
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
async function ouvrir(domaine: string, chemin: string, genre = FICHIER): Promise<Recu> {
  let adresse = new URL(`https://${domaine}${chemin}`);
  try {
    for (let i = 0; i <= REDIRECTIONS_MAX; i++) {
      const reponse = await fetch(adresse.href, {
        redirect: "manual", signal: AbortSignal.timeout(DELAI),
        headers: { "user-agent": `Untold/1.0 (${genre.agent})`, accept: genre.accept },
      });
      const suite = reponse.status >= 300 && reponse.status < 400 ? reponse.headers.get("location") : null;
      if (suite === null) return { statut: reponse.status, texte: reponse.status === 200 ? await lireDebut(reponse, genre.max) : "", vers: null, adresse: adresse.href };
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

/** Pages lues en plus de l'accueil. */
const PAGES_MAX = 3;

/** Les faits que le site écrit de lui-même. Une page que robots.txt ferme à tous les robots n'est pas ouverte. */
export async function lirePagesDuSite(domaine: string): Promise<PageLue[]> {
  const robots = await ouvrir(domaine, "/robots.txt");
  const regles = lireRobots(robots.statut === 200 && !estHtml(robots) ? robots.texte : "");
  const lire = async (chemin: string): Promise<Recu> => (peutLire(regles, "Untold", chemin) ? ouvrir(domaine, chemin, PAGE) : RIEN);
  const accueil = await lire("/");
  if (accueil.texte === "" || !accueil.adresse) return [];
  const suite = await Promise.all(choisirPages(accueil.texte, accueil.adresse, PAGES_MAX).map(lire));
  return [accueil, ...suite].flatMap((r) => {
    const passages = lirePassages(r.texte);
    return passages.length > 0 ? [{ url: r.adresse!, passages }] : [];
  });
}
