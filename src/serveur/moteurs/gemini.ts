import { assainir, marquer } from "../../commun/marqueurs.ts";
import { lireDomaine } from "../../commun/urls.ts";
import { Carnet, ErreurMoteur, liste, nombreDe, objet, reprendreLiens, requetesPropres, texteDe, type Moteur } from "./commun.ts";

// Référence : https://ai.google.dev/gemini-api/docs/generate-content/google-search
// Conditions : https://ai.google.dev/gemini-api/terms#grounding-with-google-search

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export const gemini: Moteur = {
  id: "gemini",

  preparer({ question, reglage, cle, forme }) {
    return {
      url: `${BASE}/${encodeURIComponent(reglage.modele)}:generateContent`,
      // La clé voyage en en-tête : dans l'adresse, elle finirait dans des journaux.
      entetes: { "x-goog-api-key": cle },
      corps: {
        contents: [{ role: "user", parts: [{ text: question }] }],
        generationConfig: {
          maxOutputTokens: forme?.sortieMax ?? 8192,
          ...(forme && { thinkingConfig: { thinkingLevel: "low" }, responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: forme.schema } } }),
        },
        ...(reglage.rechercheWeb && { tools: [{ google_search: {} }] }),
      },
    };
  },

  usage(json) {
    const reponse = objet(json);
    const usage = objet(reponse.usageMetadata);
    return {
      jetonsEntree: nombreDe(usage.promptTokenCount) + nombreDe(usage.toolUsePromptTokenCount),
      jetonsSortie: nombreDe(usage.candidatesTokenCount) + nombreDe(usage.thoughtsTokenCount),
      // Google facture chaque requête lancée, doublons compris.
      recherches: liste(objet(objet(liste(reponse.candidates)[0]).groundingMetadata).webSearchQueries).length,
    };
  },

  lire(json, { reglage }) {
    const reponse = objet(json);
    const candidat = objet(liste(reponse.candidates)[0]);
    const blocage = texteDe(objet(reponse.promptFeedback).blockReason);
    if (blocage) throw new ErreurMoteur("refus", blocage);
    let texte = liste(objet(candidat.content).parts)
      .map(objet).filter((partie) => partie.thought !== true).map((partie) => texteDe(partie.text)).join("");
    texte = assainir(texte);
    if (!texte.trim()) {
      const fin = texteDe(candidat.finishReason);
      throw new ErreurMoteur(/SAFETY|BLOCKLIST|PROHIBITED|SPII|RECITATION/.test(fin) ? "refus" : "vide", fin);
    }
    const appui = objet(candidat.groundingMetadata);
    const pages = liste(appui.groundingChunks).map((bloc) => objet(objet(bloc).web));
    const passages = liste(appui.groundingSupports).map(objet);
    const citees = new Set(passages.flatMap((passage) => liste(passage.groundingChunkIndices).map(Number)));
    const carnet = new Carnet();
    // L'adresse est une redirection de Google et le titre porte le nom de domaine : on garde les deux
    // tels quels, sans suivre la redirection.
    const numeros = pages.map((page, i) =>
      carnet.noter(page.uri, page.title, citees.has(i), lireDomaine(texteDe(page.domain) || texteDe(page.title)) ?? undefined));
    // L'unité des positions n'est pas documentée : on retrouve chaque passage par son texte.
    const poses: Array<{ fin: number; n: number }> = [];
    let depart = 0;
    for (const passage of passages) {
      const extrait = texteDe(objet(passage.segment).text);
      if (!extrait) continue;
      let debut = texte.indexOf(extrait, depart);
      if (debut < 0) debut = texte.indexOf(extrait);
      if (debut < 0) continue;
      depart = debut;
      for (const indice of liste(passage.groundingChunkIndices)) {
        const n = numeros[Number(indice)];
        if (n) poses.push({ fin: debut + extrait.length, n });
      }
    }
    poses.sort((a, b) => b.fin - a.fin || b.n - a.n);
    for (const { fin, n } of poses) texte = texte.slice(0, fin) + marquer(n) + texte.slice(fin);
    texte = reprendreLiens(texte, carnet);
    return {
      ...this.usage(json), texte: texte.trim(), sources: carnet.sources, requetes: requetesPropres(liste(appui.webSearchQueries)),
      tronquee: candidat.finishReason === "MAX_TOKENS",
      modele: texteDe(reponse.modelVersion) || reglage.modele,
    };
  },

  verifier: (cle) => ({ url: `${BASE}?pageSize=1`, entetes: { "x-goog-api-key": cle } }),
};
