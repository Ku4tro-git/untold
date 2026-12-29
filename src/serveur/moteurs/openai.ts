import { assainir, marquer } from "../../commun/marqueurs.ts";
import { Carnet, ErreurMoteur, liste, nombreDe, objet, reprendreLiens, requetesPropres, texteDe, type Moteur, type Objet } from "./commun.ts";

// Référence : https://developers.openai.com/api/docs/guides/tools-web-search

/** Les positions d'OpenAI comptent en points de code, JavaScript en unités UTF-16. */
function tableDesPositions(texte: string): (position: number) => number {
  if (!/[\uD800-\uDFFF]/.test(texte)) return (position) => position;
  const table: number[] = [];
  for (let i = 0; i < texte.length; i += texte.codePointAt(i)! > 0xffff ? 2 : 1) table.push(i);
  return (position) => table[position] ?? texte.length;
}

/**
 * Pose un renvoi numéroté à la fin de chaque passage cité. Quand le passage est déjà un lien écrit
 * dans la prose, `reprendreLiens` s'en charge ensuite.
 */
export function poserRenvois(brut: string, annotations: unknown[], carnet: Carnet): string {
  const versUtf16 = tableDesPositions(brut);
  const poses: Array<{ fin: number; n: number }> = [];
  for (const brute of annotations) {
    const note = objet(brute);
    if (note.type !== "url_citation") continue;
    const n = carnet.noter(note.url, note.title, true);
    if (n === null) continue;
    const debut = versUtf16(Number(note.start_index) || 0);
    const fin = versUtf16(Number(note.end_index) || 0);
    if (/https?:\/\//.test(brut.slice(debut, fin))) continue;
    poses.push({ fin, n });
  }
  poses.sort((a, b) => b.fin - a.fin || b.n - a.n);
  let texte = brut;
  for (const { fin, n } of poses) texte = texte.slice(0, fin) + marquer(n) + texte.slice(fin);
  return texte;
}

export const openai: Moteur = {
  id: "chatgpt",

  preparer({ question, lieu, reglage, cle, forme }) {
    const outil: Objet = {
      type: "web_search",
      user_location: {
        type: "approximate", country: lieu.pays, timezone: lieu.fuseau,
        ...(lieu.ville && { city: lieu.ville }), ...(lieu.region && { region: lieu.region }),
      },
    };
    return {
      url: "https://api.openai.com/v1/responses",
      entetes: { authorization: `Bearer ${cle}` },
      corps: {
        model: reglage.modele,
        input: question,
        max_output_tokens: forme?.sortieMax ?? 6000,
        ...(forme && { reasoning: { effort: "low" }, text: { format: { type: "json_schema", name: forme.nom, strict: true, schema: forme.schema } } }),
        // La réponse n'est pas conservée chez OpenAI après l'appel.
        store: false,
        ...(reglage.rechercheWeb && {
          tools: [outil],
          tool_choice: "auto",
          max_tool_calls: reglage.recherchesMax,
          include: ["web_search_call.action.sources"],
        }),
      },
    };
  },

  usage(json) {
    const reponse = objet(json);
    const usage = objet(reponse.usage);
    const recherches = liste(reponse.output).map(objet)
      .filter((e) => e.type === "web_search_call" && ["search", undefined].includes(objet(e.action).type as string | undefined)).length;
    return { jetonsEntree: nombreDe(usage.input_tokens), jetonsSortie: nombreDe(usage.output_tokens), recherches };
  },

  lire(json, { reglage }) {
    const reponse = objet(json);
    if (reponse.status === "failed") throw new ErreurMoteur("indisponible", texteDe(objet(reponse.error).message));
    const carnet = new Carnet();
    const requetes: unknown[] = [];
    let texte = "";
    const consultees: Array<[unknown, unknown]> = [];
    for (const brut of liste(reponse.output)) {
      const element = objet(brut);
      if (element.type === "web_search_call") {
        const action = objet(element.action);
        if (action.type === "search" || action.type === undefined) requetes.push(...liste(action.queries), action.query);
        for (const source of liste(action.sources)) consultees.push([objet(source).url, objet(source).title]);
        if (action.url) consultees.push([action.url, ""]);
      }
      if (element.type === "message") {
        for (const partie of liste(element.content)) {
          const morceau = objet(partie);
          if (morceau.type === "refusal") throw new ErreurMoteur("refus", texteDe(morceau.refusal));
          if (morceau.type !== "output_text") continue;
          const propre = assainir(texteDe(morceau.text));
          texte += reprendreLiens(poserRenvois(propre, liste(morceau.annotations), carnet), carnet);
        }
      }
    }
    // Les pages citées sont numérotées d'abord, les pages seulement consultées ensuite.
    for (const [adresse, titre] of consultees) carnet.noter(adresse, titre, false);
    if (!texte.trim()) throw new ErreurMoteur("vide", texteDe(objet(reponse.incomplete_details).reason));
    return {
      ...this.usage(json), texte: texte.trim(), sources: carnet.sources, requetes: requetesPropres(requetes),
      tronquee: reponse.status === "incomplete", modele: texteDe(reponse.model) || reglage.modele,
    };
  },

  verifier: (cle) => ({ url: "https://api.openai.com/v1/models", entetes: { authorization: `Bearer ${cle}` } }),
};
