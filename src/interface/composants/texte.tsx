// Affiche la réponse d'un moteur. Son texte vient du web par l'intermédiaire d'une IA : il n'est
// jamais interprété comme du HTML. On reconnaît une mise en forme simple et on fabrique nos propres
// éléments ; tout le reste s'affiche tel quel.

import type { ComponentChildren } from "preact";
import { trouver, type Marque } from "../../commun/detection.ts";
import type { SourceReponse } from "../../commun/types.ts";
import { adresseSure } from "../../commun/urls.ts";
import { typo } from "../format.ts";

/** Lien vers l'extérieur : adresse vérifiée, sans référent ni accès à notre fenêtre. */
export function LienExterne({ url, children, ...reste }: { url: string; children: ComponentChildren; class?: string; title?: string }) {
  const sure = adresseSure(url);
  if (!sure) return <span>{children}</span>;
  return <a href={sure.href} target="_blank" rel="noopener noreferrer nofollow" {...reste}>{children}</a>;
}

/** Le client est surligné, une marque suivie soulignée. `autres` : concurrents GEO, soulignés en pointillé. */
type Contexte = { marques: Marque[]; autres?: Set<string>; sources: SourceReponse[] };

export function surligner(texte: string, { marques, autres }: Pick<Contexte, "marques" | "autres">): ComponentChildren[] {
  const morceaux: ComponentChildren[] = [];
  let position = 0;
  for (const { marqueId, debut, fin } of trouver(texte, marques)) {
    if (debut > position) morceaux.push(texte.slice(position, debut));
    const { estClient } = marques.find((m) => m.id === marqueId)!;
    morceaux.push(estClient ? <mark key={debut}>{texte.slice(debut, fin)}</mark> : <span class={autres?.has(marqueId) ? "concurrent geo" : "concurrent"} key={debut}>{texte.slice(debut, fin)}</span>);
    position = fin;
  }
  if (position < texte.length) morceaux.push(texte.slice(position));
  return morceaux;
}

const DANS_LA_LIGNE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+`|\*[^\s*][^*\n]*?\*|\uE000\d{1,3}\uE001)/;

function enLigne(texte: string, contexte: Contexte): ComponentChildren[] {
  return texte.split(DANS_LA_LIGNE).map((morceau, i) => {
    if (!morceau) return null;
    if (i % 2 === 0) return surligner(morceau, contexte);
    if (morceau.startsWith("\uE000")) {
      const source = contexte.sources.find((s) => s.n === Number(morceau.slice(1, -1)));
      return source ? <span class="colle" key={i}>{"\u2060"}<LienExterne class="renvoi" url={source.u} title={source.t || source.d}>{source.n}</LienExterne></span> : null;
    }
    if (morceau.startsWith("**") || morceau.startsWith("__")) return <strong key={i}>{enLigne(morceau.slice(2, -2), contexte)}</strong>;
    if (morceau.startsWith("`")) return <code key={i}>{morceau.slice(1, -1)}</code>;
    return <em key={i}>{enLigne(morceau.slice(1, -1), contexte)}</em>;
  });
}

/** Deuxième ligne d'un tableau : des tirets et des barres, rien d'autre. */
const estFilet = (ligne: string): boolean => ligne.includes("|") && ligne.includes("-") && !/[^\s:|-]/.test(ligne);
const cellules = (ligne: string): string[] => ligne.trim().replace(/^\||\|$/g, "").split("|", 12).map((c) => c.trim());

export function TexteReponse({ texte, ...contexte }: { texte: string } & Contexte) {
  const lignes = typo(texte).split("\n");
  const blocs: ComponentChildren[] = [];
  let i = 0;
  while (i < lignes.length) {
    const ligne = lignes[i]!;
    if (!ligne.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(ligne)) { i++; continue; }
    const titre = /^\s*#{1,6}\s+(.*)$/.exec(ligne);
    if (titre) {
      blocs.push(<p class="intertitre" key={i}>{enLigne(titre[1]!.replace(/\*\*/g, ""), contexte)}</p>);
      i++;
      continue;
    }
    if (ligne.trim().startsWith("|") && estFilet(lignes[i + 1] ?? "")) {
      const depart = i;
      const rangees: string[][] = [];
      for (; i < lignes.length && lignes[i]!.trim().startsWith("|"); i++) if (i !== depart + 1) rangees.push(cellules(lignes[i]!));
      const [tete, ...corps] = rangees;
      blocs.push(
        <div class="defile" key={depart} tabIndex={0} role="region" aria-label="Tableau de la réponse"><table>
          <thead><tr>{tete!.map((c, j) => <th key={j}>{enLigne(c, contexte)}</th>)}</tr></thead>
          <tbody>{corps.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{enLigne(c, contexte)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
      continue;
    }
    if (/^\s*([-*•]|\d{1,2}[.)])\s+/.test(ligne)) {
      const depart = i;
      const elements: Array<{ marque: string; niveau: number; texte: string }> = [];
      for (; i < lignes.length; i++) {
        const element = /^(\s*)([-*•]|\d{1,2}[.)])\s+(.*)$/.exec(lignes[i]!);
        if (element) elements.push({ niveau: Math.min(2, Math.floor(element[1]!.length / 2)), marque: /\d/.test(element[2]!) ? element[2]! : "", texte: element[3]! });
        else if (lignes[i]!.trim() && /^\s{2,}/.test(lignes[i]!) && elements.length > 0) elements.at(-1)!.texte += ` ${lignes[i]!.trim()}`;
        else if (!lignes[i]!.trim() && /^\s*([-*•]|\d{1,2}[.)])\s+/.test(lignes[i + 1] ?? "")) continue;
        else break;
      }
      blocs.push(
        <ul key={depart}>{elements.map((e, k) => (
          <li key={k} class={`niveau-${e.niveau}`}><span class="puce" aria-hidden={!e.marque}>{e.marque || "\u2022"}</span><span>{enLigne(e.texte, contexte)}</span></li>
        ))}</ul>,
      );
      continue;
    }
    const depart = i;
    const paragraphe: string[] = [];
    for (; i < lignes.length && lignes[i]!.trim() && !/^\s*(#{1,6}\s|[-*•]\s|\d{1,2}[.)]\s|\|)/.test(lignes[i]!); i++) paragraphe.push(lignes[i]!.replace(/^\s*>\s?/, "").trim());
    if (paragraphe.length === 0) { paragraphe.push(ligne.trim()); i++; }
    blocs.push(<p key={depart}>{enLigne(paragraphe.join(" "), contexte)}</p>);
  }
  return <div class="reponse">{blocs}</div>;
}
