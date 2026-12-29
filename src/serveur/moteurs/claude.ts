import { assainir, marquer } from "../../commun/marqueurs.ts";
import { Carnet, ErreurMoteur, liste, nombreDe, objet, reprendreLiens, requetesPropres, texteDe, type Moteur, type Objet } from "./commun.ts";

// Référence : https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool

/** Longueur au-delà de laquelle un passage écrit avant une recherche n'est plus une simple annonce. */
const ANNONCE = 240;

const ENTETES = (cle: string): Record<string, string> => ({ "x-api-key": cle, "anthropic-version": "2026-10-21" });

export const claude: Moteur = {
  id: "claude",

  preparer({ question, lieu, reglage, cle, forme }) {
    const outil: Objet = {
      type: "web_search_20250305", name: "web_search", max_uses: reglage.recherchesMax,
      user_location: {
        type: "approximate", country: lieu.pays, timezone: lieu.fuseau,
        ...(lieu.ville && { city: lieu.ville }), ...(lieu.region && { region: lieu.region }),
      },
    };
    return {
      url: "https://api.anthropic.com/v1/messages",
      entetes: ENTETES(cle),
      corps: {
        model: reglage.modele,
        // La réflexion compte dans cette longueur : un classement n'en demande presque pas.
        max_tokens: forme?.sortieMax ?? 6000,
        ...(forme && { output_config: { effort: "low", format: { type: "json_schema", schema: forme.schema } } }),
        messages: [{ role: "user", content: question }],
        ...(reglage.rechercheWeb && { tools: [outil] }),
      },
    };
  },

  usage(json) {
    const usage = objet(objet(json).usage);
    return {
      jetonsEntree: nombreDe(usage.input_tokens) + nombreDe(usage.cache_creation_input_tokens) + nombreDe(usage.cache_read_input_tokens),
      jetonsSortie: nombreDe(usage.output_tokens),
      recherches: nombreDe(objet(usage.server_tool_use).web_search_requests),
    };
  },

  lire(json, { reglage }) {
    const reponse = objet(json);
    if (reponse.stop_reason === "refusal") throw new ErreurMoteur("refus");
    const carnet = new Carnet();
    const requetes: unknown[] = [];
    const consultees: Array<[unknown, unknown]> = [];
    // La réponse arrive en passages séparés par les recherches.
    const passages: Array<{ texte: string; cite: boolean; avantRecherche: boolean }> = [];
    let ouvert = false;
    for (const bloc of liste(reponse.content).map(objet)) {
      if (bloc.type === "text") {
        if (!ouvert) passages.push({ texte: "", cite: false, avantRecherche: false });
        ouvert = true;
        const passage = passages.at(-1)!;
        const brut = assainir(texteDe(bloc.text));
        const renvois = new Set<number>();
        for (const citation of liste(bloc.citations)) {
          const n = carnet.noter(objet(citation).url, objet(citation).title, true);
          if (n !== null) renvois.add(n);
        }
        passage.cite ||= renvois.size > 0;
        passage.texte += brut.trimEnd() + [...renvois].map(marquer).join("") + brut.slice(brut.trimEnd().length);
        continue;
      }
      if (bloc.type === "server_tool_use" && bloc.name === "web_search") {
        requetes.push(objet(bloc.input).query);
        if (ouvert) passages.at(-1)!.avantRecherche = true;
        ouvert = false;
      }
      if (bloc.type === "web_search_tool_result") for (const page of liste(bloc.content)) consultees.push([objet(page).url, objet(page).title]);
    }
    // "Je vais chercher..." précède souvent une recherche : une annonce courte et sans source ne fait pas partie de la réponse.
    const utiles = passages.filter((p) => !p.avantRecherche || p.cite || p.texte.trim().length > ANNONCE);
    const interrompue = ["max_tokens", "pause_turn", "model_context_window_exceeded"].includes(texteDe(reponse.stop_reason));
    // Coupée avant d'avoir répondu, il ne reste que l'annonce : la compter donnerait un faux "absent".
    const retenus = utiles.some((p) => p.texte.trim()) ? utiles : interrompue ? [] : passages;
    const texte = reprendreLiens(retenus.map((p) => p.texte.trim()).filter(Boolean).join("\n\n"), carnet).trim();
    for (const [adresse, titre] of consultees) carnet.noter(adresse, titre, false);
    if (!texte) throw new ErreurMoteur("vide", texteDe(reponse.stop_reason));
    return {
      ...this.usage(json), texte, sources: carnet.sources, requetes: requetesPropres(requetes),
      tronquee: interrompue,
      modele: texteDe(reponse.model) || reglage.modele,
    };
  },

  verifier: (cle) => ({ url: "https://api.anthropic.com/v1/models?limit=1", entetes: ENTETES(cle) }),
};
