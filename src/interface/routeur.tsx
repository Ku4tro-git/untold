import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

// GitHub Pages ne sert qu'une page : l'adresse intérieure vit dans l'ancre, "#/clients/abc". Une ancre ne
// part jamais vers le serveur, ce qui convient aussi aux secrets portés par un lien. La démonstration est
// publiée dans un cadre qui n'admet que des ancres simples : "/clients/abc" y devient "#clients--abc".

export function cheminCourant(): string {
  const ancre = location.hash.slice(1);
  if (__DEMO__) return `/${ancre.replace(/^accueil$/, "").replaceAll("--", "/")}`;
  return ancre.startsWith("/") ? ancre : "/";
}
const adresse = (chemin: string): string => (__DEMO__ ? `#${chemin.slice(1).replaceAll("/", "--") || "accueil"}` : `#${chemin}`);

/** Adresse complète d'une page, à copier dans un message. */
export const lienComplet = (chemin: string): string => location.origin + location.pathname + adresse(chemin);

const abonnes = new Set<() => void>();
const prevenir = (): void => abonnes.forEach((f) => f());
addEventListener("hashchange", prevenir);

// Chaque page de l'historique garde sa hauteur de défilement et la page d'où l'on venait.
type Etape = { y?: number; de?: string };
const etape = (): Etape => { try { return (history.state as Etape | null) ?? {}; } catch { return {}; } };
const noter = (suite: Etape): void => { try { history.replaceState({ ...etape(), ...suite }, ""); } catch { /* Cadre qui refuse l'historique : on repart du haut. */ } };
let retour = false;
/** Revient à cette hauteur dès que la page est assez longue, sauf si l'on se met à la parcourir. */
function rendrePlace(y: number): void {
  const fin = performance.now() + 2000;
  const abandon = new AbortController();
  retour = true;
  for (const geste of ["wheel", "touchstart", "keydown", "pointerdown"]) addEventListener(geste, () => abandon.abort(), { signal: abandon.signal, passive: true });
  const essayer = (): void => {
    if (!abandon.signal.aborted) scrollTo(0, y);
    if (abandon.signal.aborted || Math.abs(scrollY - y) < 2 || performance.now() > fin) { retour = false; abandon.abort(); } else requestAnimationFrame(essayer);
  };
  requestAnimationFrame(essayer);
}
try { history.scrollRestoration = "manual"; } catch { /* Même cas. */ }
let attente = 0;
addEventListener("scroll", () => {
  clearTimeout(attente);
  attente = setTimeout(() => { if (!retour) noter({ y: scrollY }); }, 250);
}, { passive: true });
addEventListener("popstate", () => {
  rendrePlace(etape().y ?? 0);
});

/** La page qui a mené à celle-ci, ou rien quand on l'a ouverte directement. */
export const provenance = (): string | undefined => etape().de;

export function aller(chemin: string, remplacer = false): void {
  const ici = cheminCourant();
  if (chemin === ici) return;
  clearTimeout(attente);
  if (!remplacer) noter({ y: scrollY });
  location[remplacer ? "replace" : "assign"](adresse(chemin));
  if (!remplacer) noter({ de: ici });
  scrollTo(0, 0);
  prevenir();
}

export function useChemin(): string {
  const [chemin, setChemin] = useState(cheminCourant);
  useEffect(() => {
    const lire = (): void => setChemin(cheminCourant());
    abonnes.add(lire);
    return () => { abonnes.delete(lire); };
  }, []);
  return chemin;
}

/** `revenir` : quand on vient justement de cette page, le lien recule dans l'historique au lieu d'y ajouter une étape. */
export function Lien({ vers, children, revenir = false, ...reste }: { vers: string; children: ComponentChildren; revenir?: boolean; class?: string; "aria-current"?: "page" | undefined; onClick?: () => void; title?: string }) {
  return (
    <a {...reste} href={adresse(vers)} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      reste.onClick?.();
      if (revenir && provenance() === vers) history.back();
      else aller(vers);
    }}>{children}</a>
  );
}

/** "/clients/:id" appliqué à "/clients/abc" donne { id: "abc" }. */
export function correspondre(motif: string, chemin: string): Record<string, string> | null {
  const [a, b] = [motif, chemin.replace(/\/+$/, "") || "/"].map((c) => c.split("/"));
  if (a!.length !== b!.length) return null;
  const params: Record<string, string> = {};
  for (const [i, partie] of a!.entries()) {
    if (partie.startsWith(":")) params[partie.slice(1)] = b![i]!;
    else if (partie !== b![i]) return null;
  }
  return params;
}

/** Lit le secret au bout d'un lien ("#/rapport/abc"), puis l'efface de la barre d'adresse et de l'historique. */
export function prendreSecret(): string {
  if (__DEMO__) return "demonstration";
  const [, page = "", secret = ""] = cheminCourant().split("/");
  if (secret) history.replaceState(null, "", adresse(`/${page}`));
  return secret;
}
