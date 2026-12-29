import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { moisPrecedent, prochainReleve } from "../src/commun/calendrier.ts";
import { classer, extraire, trouver, type Marque } from "../src/commun/detection.ts";
import { decouper, domaineNu, marquer } from "../src/commun/marqueurs.ts";
import { coutDe, reglageParDefaut } from "../src/commun/moteurs.ts";
import { comparer, marge } from "../src/commun/statistiques.ts";
import { appartientA, lireDomaine } from "../src/commun/urls.ts";
import { claude } from "../src/serveur/moteurs/claude.ts";
import { Carnet, expurger, reprendreLiens } from "../src/serveur/moteurs/commun.ts";
import { gemini } from "../src/serveur/moteurs/gemini.ts";
import { interpreter } from "../src/serveur/moteurs/index.ts";
import { openai } from "../src/serveur/moteurs/openai.ts";

const marque = (id: string, nom: string, plus: Partial<Marque> = {}): Marque => ({ id, nom, variantes: [], domaines: [], estClient: false, casse: false, ...plus });
const noms = (texte: string, ...marques: Marque[]): string[] => trouver(texte, marques).map((o) => `${o.marqueId}:${texte.slice(o.debut, o.fin)}`);

describe("Repérage des marques", () => {
  it("ignore accents, casse, tirets et apostrophes typographiques", () => {
    const m = marque("a", "L'Hôtel Saint-Éloi & Fils");
    assert.deepEqual(noms("Dormir à l’hotel saint eloi et fils, puis repartir", m), ["a:l’hotel saint eloi et fils"]);
    assert.deepEqual(noms("**L'HÔTEL SAINT\u2011ÉLOI & FILS**", m), ["a:L'HÔTEL SAINT\u2011ÉLOI & FILS"]);
  });
  it("ne confond pas un nom avec un mot qui le contient ou le prolonge", () => {
    const m = marque("a", "Dupont");
    assert.deepEqual(noms("Dupontel, Dupont-Martin, Van-Dupont et Lédupont", m), []);
    assert.deepEqual(noms("- Dupont\n-Dupont, (Dupont). Dupont.fr", m).length, 4);
  });
  it("respecte les majuscules quand le nom est un mot courant", () => {
    assert.deepEqual(noms("un orange vif chez Orange", marque("o", "Orange", { casse: true })), ["o:Orange"]);
  });
  it("retient le nom suivi le plus long et ne compte pas deux fois", () => {
    const trouves = trouver("La Menuiserie Tessandrel, puis Tessandrel seul", [marque("court", "Tessandrel"), marque("long", "Menuiserie Tessandrel")]);
    assert.deepEqual(classer(trouves), [{ marqueId: "long", rang: 1, occurrences: 1 }, { marqueId: "court", rang: 2, occurrences: 1 }]);
  });
  it("ne compte pas un nom présent seulement dans une adresse", () => {
    assert.deepEqual(noms("Voir https://www.dupont.example/dupont pour les tarifs", marque("a", "Dupont")), []);
  });
  it("garde des positions justes avec emojis, ligatures et accents décomposés", () => {
    const texte = "🪵🪵 Un cœur de chêne chez Cœur de Bois, e\u0301lu meilleur artisan";
    assert.deepEqual(noms(texte, marque("a", "Coeur de bois")), ["a:Cœur de Bois"]);
    assert.deepEqual(noms(texte, marque("b", "Élu")), ["b:e\u0301lu"]);
  });
  it("traite un nom piégé comme du texte, sans expression régulière", () => {
    assert.deepEqual(noms("C++ (Paris) et a.b", marque("a", "C++ (Paris)"), marque("b", "a.b")), ["a:C++ (Paris)", "b:a.b"]);
    const debut = performance.now();
    noms(`${"a ".repeat(20_000)}!`, marque("a", "a a a a a a a a a a b"));
    assert.ok(performance.now() - debut < 500);
  });
  it("extrait la phrase de la mention sans sa mise en forme", () => {
    const texte = `Premier point. Pour un escalier, **Tessandrel**${marquer(2)} est souvent citée. Autre phrase.`;
    assert.equal(extraire(texte, trouver(texte, [marque("a", "Tessandrel")])[0]!), "Pour un escalier, Tessandrel est souvent citée.");
  });
});

describe("Adresses", () => {
  it("lit un domaine saisi à la main et refuse le reste", () => {
    for (const saisie of ["Exemple.fr", "www.exemple.fr", "https://www.exemple.fr/page?x=1", "http://exemple.fr"]) assert.equal(lireDomaine(saisie), "exemple.fr");
    assert.equal(lireDomaine("boutique-café.fr"), "xn--boutique-caf-meb.fr");
    for (const saisie of ["", "exemple", "deux mots.fr", "javascript:alert(1)", "https://a@b.fr", "exemple.fr:8080", "192.168.0.1", "-a.fr"]) assert.equal(lireDomaine(saisie), null, saisie);
  });
  it("reconnaît les sous-domaines et pas les sosies", () => {
    assert.ok(appartientA("dupont.fr", "dupont.fr") && appartientA("blog.dupont.fr", "dupont.fr"));
    assert.ok(!appartientA("nondupont.fr", "dupont.fr") && !appartientA("dupont.fr.pirate.com", "dupont.fr"));
  });
  it("remplace les liens de la prose par des renvois", () => {
    const carnet = new Carnet();
    const lu = reprendreLiens("Bon choix ([a.example](https://a.example/x?utm_source=openai), [b.example](https://b.example)). Voir [Maison Aubrelin](https://c.example/wiki_(bois)) ou https://d.example/y.", carnet);
    assert.equal(lu, `Bon choix${marquer(1)}${marquer(2)}. Voir Maison Aubrelin${marquer(3)} ou ${domaineNu("d.example")}${marquer(4)}.`);
    assert.deepEqual(carnet.sources.map((s) => s.u), ["https://a.example/x", "https://b.example/", "https://c.example/wiki_(bois)", "https://d.example/y"]);
    assert.deepEqual(decouper(`a${marquer(12)}b`), [{ texte: "a" }, { source: 12 }, { texte: "b" }]);
  });
});

describe("Réponse de Claude en plusieurs passages", () => {
  const lire = (content: unknown[]): string => claude.lire({ stop_reason: "end_turn", content, usage: {} },
    { question: "?", lieu: { pays: "FR", ville: null, region: null, fuseau: "Europe/Paris" }, reglage: reglageParDefaut("claude"), cle: "k" }).texte;
  const recherche = [{ type: "server_tool_use", name: "web_search", input: { query: "q" } }, { type: "web_search_tool_result", content: [] }];
  it("retire l'annonce d'une recherche et garde le reste, même écrit avant une dernière recherche", () => {
    const longue = `La **Menuiserie Tessandrel** arrive en tête pour les escaliers. ${"Atelier à Quetigny, trente ans de métier. ".repeat(8)}`;
    const lu = lire([{ type: "text", text: "Je vais chercher des menuisiers." }, ...recherche, { type: "text", text: longue }, ...recherche, { type: "text", text: "Pour le budget, comptez 5 000 euros." }]);
    assert.ok(!lu.includes("Je vais chercher"));
    assert.ok(lu.includes("Menuiserie Tessandrel") && lu.endsWith("comptez 5 000 euros."), lu);
    const citee = lire([{ type: "text", text: "Tessandrel est reconnue.", citations: [{ url: "https://a.example", title: "A" }] }, ...recherche, { type: "text", text: "Voilà." }]);
    assert.ok(citee.startsWith("Tessandrel est reconnue."), "un passage court mais sourcé fait partie de la réponse");
    assert.equal(lire([{ type: "text", text: "Seule phrase écrite." }, ...recherche]), "Seule phrase écrite.");
    // Coupée avant d'avoir répondu : une annonce seule n'est pas une réponse où le client serait absent.
    assert.throws(() => claude.lire({ stop_reason: "pause_turn", content: [{ type: "text", text: "Je vais chercher." }, ...recherche], usage: {} },
      { question: "?", lieu: { pays: "FR", ville: null, region: null, fuseau: "Europe/Paris" }, reglage: reglageParDefaut("claude"), cle: "k" }), /vide/);
  });
});

describe("Textes difficiles", () => {
  it("ne prend pas une adresse donnée en source pour une mention", () => {
    const m = marque("a", "Dupont");
    const lire = (texte: string): string[] => noms(reprendreLiens(texte, new Carnet()), m);
    assert.deepEqual(lire("Une adresse connue à Dijon.\n\nSource : https://www.dupont.example/avis"), []);
    assert.deepEqual(lire("Une adresse connue ([dupont.example](https://dupont.example))."), []);
    assert.deepEqual(lire("Le site [Dupont](https://dupont.example/) ou Dupont.example, au choix."), ["a:Dupont", "a:Dupont"]);
  });
  it("remplace les numéros de source écrits par le moteur", () => {
    const carnet = new Carnet();
    assert.equal(reprendreLiens("Conseillé [[1]](https://a.example/x) et noté [2](https://b.example/) ([3](https://c.example/)).", carnet), `Conseillé ${marquer(2)} et noté ${marquer(3)}${marquer(1)}.`);
    assert.deepEqual(carnet.sources.map((s) => s.t), ["", "", ""]);
  });
  it("lit vite un texte dégénéré", () => {
    const debut = performance.now();
    for (const motif of [" ", "\n", "[", "(", "[a](", "([a](https://a.b/", "https://a.b/(((", "**", "a "]) {
      const carnet = new Carnet();
      trouver(reprendreLiens(motif.repeat(30_000 / motif.length), carnet), [marque("a", "a a a a b")]);
    }
    assert.ok(performance.now() - debut < 600, `${performance.now() - debut} ms`);
  });
});

describe("Lecture des moteurs", () => {
  const demande = (moteur: "chatgpt" | "gemini" | "claude") => ({ question: "?", lieu: { pays: "FR", ville: "Dijon", region: null, fuseau: "Europe/Paris" }, reglage: reglageParDefaut(moteur), cle: "k" });

  it("OpenAI : positions en points de code, même après des emojis", () => {
    const texte = "🪵🪵 Tessandrel est cité. Fin.";
    const fin = [..."🪵🪵 Tessandrel est cité."].length;
    const lu = openai.lire({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: texte, annotations: [{ type: "url_citation", start_index: 3, end_index: fin, url: "https://a.example", title: "A" }] }] }] }, demande("chatgpt"));
    assert.equal(lu.texte, `🪵🪵 Tessandrel est cité.${marquer(1)} Fin.`);
  });
  it("OpenAI : demande la recherche, les sources et la localisation", () => {
    const { url, corps } = openai.preparer(demande("chatgpt"));
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.deepEqual((corps as { tools: unknown }).tools, [{ type: "web_search", user_location: { type: "approximate", country: "FR", timezone: "Europe/Paris", city: "Dijon" } }]);
  });
  it("Gemini : retrouve chaque passage cité par son texte et garde le domaine annoncé", () => {
    const lu = gemini.lire({
      candidates: [{
        content: { parts: [{ text: "Élégant. Tessandrel est cité. Fin." }] },
        groundingMetadata: {
          webSearchQueries: ["menuisier dijon"],
          groundingChunks: [{ web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA", title: "tessandrel.example" } }, { web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/BBB", title: "Une page sans domaine" } }],
          groundingSupports: [{ segment: { startIndex: 11, endIndex: 31, text: "Tessandrel est cité." }, groundingChunkIndices: [0] }],
        },
      }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 7 },
    }, demande("gemini"));
    assert.equal(lu.texte, `Élégant. Tessandrel est cité.${marquer(1)} Fin.`);
    assert.deepEqual(lu.sources.map((s) => [s.d, s.c]), [["tessandrel.example", true], ["", false]]);
    assert.deepEqual([lu.recherches, lu.jetonsSortie], [1, 12]);
  });
  it("Gemini : le nom du modèle ne peut pas détourner l'adresse appelée", () => {
    const d = demande("gemini");
    const { url } = gemini.preparer({ ...d, reglage: { ...d.reglage, modele: "../../autre?x=" } });
    assert.ok(url.startsWith("https://generativelanguage.googleapis.com/v1beta/models/..%2F..%2Fautre%3Fx%3D:generateContent"));
  });
  it("Claude : garde la réponse finale, ses citations et les pages consultées", () => {
    const lu = claude.lire({
      stop_reason: "end_turn", model: "claude-sonnet-5-6",
      content: [
        { type: "text", text: "Je cherche." }, { type: "server_tool_use", name: "web_search", input: { query: "q1" } },
        { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://a.example/1", title: "A" }, { type: "web_search_result", url: "https://b.example/1", title: "B" }] },
        { type: "text", text: `${"Un paragraphe assez long pour être la vraie réponse. ".repeat(3)}` },
        { type: "text", text: "Tessandrel est cité. ", citations: [{ type: "web_search_result_location", url: "https://b.example/1", title: "B" }, { type: "web_search_result_location", url: "https://b.example/1", title: "B" }] },
      ],
      usage: { input_tokens: 5, output_tokens: 6, server_tool_use: { web_search_requests: 1 } },
    }, demande("claude"));
    assert.ok(!lu.texte.includes("Je cherche") && lu.texte.endsWith(`Tessandrel est cité.${marquer(1)}`));
    assert.deepEqual(lu.sources.map((s) => [s.d, s.c]), [["b.example", true], ["a.example", false]]);
  });
  it("traduit les refus des fournisseurs", () => {
    const code = (statut: number, error: unknown): string => interpreter(statut, { error }, 0).code;
    assert.equal(code(401, { message: "x" }), "cle_refusee");
    assert.equal(code(400, { status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key." }), "cle_refusee");
    assert.equal(code(429, { code: "insufficient_quota", message: "You exceeded your current quota" }), "credit_epuise");
    assert.equal(code(400, { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." }), "credit_epuise");
    assert.equal(code(429, { type: "rate_limit_error", message: "x" }), "debit");
    assert.equal(interpreter(429, { error: { status: "RESOURCE_EXHAUSTED", message: "You exceeded your current quota. Please retry in 32.4s." } }, 0).attendre, 33);
    assert.equal(code(403, { code: "unsupported_country_region_territory", message: "x" }), "region");
    assert.equal(code(400, { message: "Web search is not enabled for this organization" }), "recherche_coupee");
    assert.equal(code(404, { message: "x" }), "modele");
    assert.equal(code(529, { type: "overloaded_error", message: "x" }), "indisponible");
    assert.ok(!expurger("key sk-proj-abcdEFGH1234 and AIzaSyD-abc123 and sk-ant-api03-xyz").match(/abcd|SyD|xyz/));
  });
});

describe("Calculs", () => {
  it("donne une marge large sur peu de réponses et étroite sur beaucoup", () => {
    const [bas, haut] = marge(2, 3);
    assert.ok(bas < 0.25 && haut > 0.9);
    const [b, h] = marge(420, 1000);
    assert.ok(h - b < 0.07 && b < 0.42 && h > 0.42);
    assert.deepEqual(marge(0, 0), [0, 1]);
  });
  it("ne parle d'évolution que si l'écart dépasse le hasard", () => {
    assert.deepEqual(comparer(2, 3, 1, 3), { points: 33, net: false });
    assert.deepEqual(comparer(45, 60, 20, 60), { points: 42, net: true });
    assert.equal(comparer(1, 3, 0, 0), null);
  });
  it("décompte les recherches offertes avant de facturer", () => {
    const tarif = { entree: 1, sortie: 2, recherche: 14, offertes: 5000 };
    assert.equal(coutDe(tarif, { entree: 100, sortie: 50, recherches: 3 }, 4999), 200 + 2 * 14_000);
    assert.equal(coutDe(tarif, { entree: 0, sortie: 0, recherches: 3 }, 0), 0);
  });
  it("garde l'heure locale au changement d'heure", () => {
    const rythme = { frequence: "quotidien", jour: 1, heure: 5, fuseau: "Europe/Paris" } as const;
    const iso = (a: number, m: number, j: number, h: number): string => new Date(prochainReleve(rythme, Date.UTC(a, m, j, h))!).toISOString();
    assert.equal(iso(2027, 2, 27, 12), "2027-03-28T03:00:00.000Z");
    assert.equal(iso(2027, 9, 30, 12), "2027-10-31T04:00:00.000Z");
    assert.equal(new Date(prochainReleve({ ...rythme, frequence: "mensuel", jour: 15 }, Date.UTC(2026, 11, 20))!).toISOString(), "2027-01-15T04:00:00.000Z");
    assert.equal(prochainReleve({ ...rythme, frequence: "manuel" }, 0), null);
    assert.equal(moisPrecedent("2027-01"), "2026-12");
  });
});

describe("Export CSV", () => {
  it("neutralise les formules et garde guillemets, retours à la ligne et nombres", async () => {
    // L'interface lit cette constante, posée par l'outil de construction.
    (globalThis as { __DEMO__?: boolean }).__DEMO__ = false;
    const { cellule, versCsv } = await import("../src/interface/export.ts");
    assert.deepEqual(["=1+1", "+33 3 80", "-2+3", "@SUM(A1)", " =cmd", "\t=1"].map(cellule), ['"\'=1+1"', '"\'+33 3 80"', '"\'-2+3"', '"\'@SUM(A1)"', '" \'=cmd"', '"\t\'=1"']);
    // Entre guillemets, une virgule ne crée pas une nouvelle cellule dans un tableur anglophone.
    assert.equal(cellule("Tessandrel,=1+1, soit -2 % ; @x"), '"Tessandrel,\'=1+1, soit -2 % ; \'@x"');
    assert.equal(cellule('dit "oui"; puis\nnon'), '"dit ""oui""; puis\nnon"');
    assert.deepEqual([cellule(-3), cellule(null), cellule(true), cellule("Dijon")], ["-3", "", "oui", '"Dijon"']);
    const csv = versCsv([{
      date: Date.UTC(2026, 11, 21, 5, 2), question: "Quel menuisier ?", theme: null, moteur: "chatgpt", modele: "chat-latest", origine: "api",
      nomme: true, cite: false, rang: 2, extrait: '=HYPERLINK("https://pirate.example";"clic")', sources: ["https://a.example/x,=1", "https://b.example"],
      marques: ["Atelier Corvéon", "Menuiserie Tessandrel"], geo: null,
    }]);
    assert.equal(csv.split("\r\n")[1], `"2026-12-21 05:02";"Quel menuisier ?";;"ChatGPT";"chat-latest";"API";oui;non;2;"'=HYPERLINK(""https://pirate.example"";""clic"")";"https://a.example/x%2C=1 https://b.example";"Atelier Corvéon | Menuiserie Tessandrel"`);
    assert.ok(!csv.includes("GEO"), "le client ne sait pas que cette colonne existe");
  });
});
