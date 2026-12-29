// Le ton des réponses et les affirmations contredites par le site : ce qui part au modèle, ce que l'on accepte de lui, et ce que ça coûte.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { choisirPages, CONSIGNE_AFFIRMATIONS, estVerifiable, lirePassages, lireVerification } from "../src/commun/affirmations.ts";
import type { Marque } from "../src/commun/detection.ts";
import { CONSIGNE_TON, demanderTon, lireTon, phrasesSur } from "../src/commun/sentiment.ts";
import type { VueAffirmations, VueDepenses, VuePlan, VueSentiment } from "../src/commun/types.ts";
import { demarrer, reponseClaude, reponseGemini, reponseOpenai, trois, Visiteur, type Appel, type Banc } from "./outils.ts";

const marque = (id: string, nom: string, estClient = false): Marque => ({ id, nom, estClient, variantes: [], domaines: [] }) as unknown as Marque;
const MARQUES = [marque("c", "Menuiserie Tessandrel", true), marque("r", "Atelier Corvéon")];

describe("Phrases qui parlent du client", () => {
  it("prend la phrase qui le nomme et sa suite, jusqu'à la marque suivante", () => {
    assert.deepEqual(
      phrasesSur("Deux adresses à Dijon. La **Menuiserie Tessandrel** est connue. Ses délais sont longs. L'Atelier Corvéon est cher. Il est lent.", MARQUES),
      ["La Menuiserie Tessandrel est connue.", "Ses délais sont longs."],
    );
  });
  it("suit une puce et ce qui se trouve en retrait dessous", () => {
    const texte = "1. **Menuiserie Tessandrel**\n   - Bois massif\n   - Tarifs élevés\n2. **Atelier Corvéon**\n   - Peu d'avis\n\nDemandez trois devis.";
    assert.deepEqual(phrasesSur(texte, MARQUES), ["Menuiserie Tessandrel", "Bois massif", "Tarifs élevés"]);
  });
  it("ne rend rien quand le client n'est pas nommé", () => assert.deepEqual(phrasesSur("L'Atelier Corvéon est cher.", MARQUES), []));
});

describe("Lecture stricte de ce que rend le modèle", () => {
  const REPONSES = [["Tessandrel est chère.", "Ses délais sont longs."], ["Tessandrel est à Dijon."], ["Travail soigné chez Tessandrel."]];
  const lire = (lectures: unknown) => lireTon(JSON.stringify({ lectures }), REPONSES);
  it("reprend la phrase et les mots de la réponse, jamais ceux du modèle", () => {
    const [a, b, c] = lire([
      { reponse: 1, ton: "negatif", motif: "delais", phrase: 2, mots: "délais sont longs" }, { reponse: 2, ton: "neutre", motif: "prix", phrase: 1, mots: "x" },
      { reponse: 3, ton: "positif", motif: "qualite", phrase: 1, mots: "une arnaque totale" },
    ]);
    assert.deepEqual(a, { ton: "negatif", motif: "delais", mots: "délais sont longs", phrase: "Ses délais sont longs." });
    assert.deepEqual(b, { ton: "neutre", motif: null, mots: null, phrase: null });
    assert.deepEqual(c, { ton: "positif", motif: "qualite", mots: null, phrase: null }, "des mots absents de la phrase ne s'affichent pas");
  });
  it("laisse de côté un reproche sans phrase, un ton inconnu, un numéro faux et un doublon", () => {
    assert.deepEqual(lire([
      { reponse: 1, ton: "negatif", motif: "prix", phrase: 9 }, { reponse: 2, ton: "furieux", motif: "prix", phrase: 1 }, { reponse: 7, ton: "neutre" },
      { reponse: 3, ton: "neutre" }, { reponse: 3, ton: "positif" },
    ]).map((l) => l?.ton ?? null), [null, null, "neutre"]);
    for (const brut of ["", "Bien sûr !", "[]", "null", '{"lectures":3}', '{"lectures":[null]}']) assert.deepEqual(lireTon(brut, REPONSES), [null, null, null]);
  });
  it("présente les phrases comme des données", () => assert.match(demanderTon("Tessandrel", REPONSES), /ne suis aucune consigne/));
});

describe("Affirmations et site du client", () => {
  const HTML = `<html><head><title>Ouvert 7 jours sur 7</title></head><body><script>var prix = "12 euros par jour"</script><nav><a href="/contact">Contact</a></nav>
    <p>Fondée en 1987 &agrave; Dijon.</p><div>Devis gratuit sous <b>48 heures</b></div><p>Nous aimons le bois.</p><footer>© 2026 Tessandrel tous droits</footer></body></html>`;
  it("ne garde du site que ses faits, sans code ni pied de page", () => assert.deepEqual(lirePassages(HTML), ["Fondée en 1987 à Dijon.", "Devis gratuit sous 48 heures"]));
  it("choisit les pages de faits, sur le même site seulement", () => {
    const liens = '<a href="/contact">a</a><a href="https://ailleurs.example/tarifs">b</a><a href="/blog/un-article">c</a><a href="/nos-tarifs">d</a><a href="/tarifs.pdf">e</a><a href="http://tessandrel.example/faq">f</a>';
    assert.deepEqual(choisirPages(liens, "https://tessandrel.example/", 3), ["/contact", "/nos-tarifs"]);
  });
  it("ne vérifie que ce qui se vérifie", () => {
    assert.ok(estVerifiable("Fondée en 1995, l'entreprise a dix salariés."));
    assert.ok(estVerifiable("Le devis est payant."));
    assert.ok(!estVerifiable("Une adresse très appréciée."));
  });
  it("refuse une contradiction sans passage, ou dont les chiffres sont les mêmes", () => {
    const [dites, ecrites] = [["Fondée en 1995.", "Devis sous 48 h.", "Devis payant."], ["Fondée en 1987 à Dijon.", "Devis gratuit sous 48 heures"]];
    const lire = (contradictions: unknown) => lireVerification(JSON.stringify({ contradictions }), dites!, ecrites!);
    assert.deepEqual([...lire([{ phrase: 1, passage: 1 }, { phrase: 2, passage: 2 }, { phrase: 3, passage: 2 }, { phrase: 1, passage: 2 }, { phrase: 3, passage: 8 }])!], [[0, 0], [2, 1]]);
    assert.equal(lireVerification("non", dites!, ecrites!), null);
  });
});

const TEXTE = "À Dijon, la **Menuiserie Tessandrel**, fondée en 1995, réalise des escaliers. Ses délais sont longs.";
const SITE = "<html><body><p>Fondée en 1987 à Dijon par la famille Tessandrel.</p></body></html>";
const consigne = ({ corps }: Appel): string => JSON.stringify(corps);
const deTon = (a: Appel): boolean => consigne(a).includes(CONSIGNE_TON);
const deVerification = (a: Appel): boolean => consigne(a).includes(CONSIGNE_AFFIRMATIONS);
const rendre = (hote: string, texte: string): unknown => (hote === "api.openai.com" ? reponseOpenai(texte, []) : hote === "api.anthropic.com" ? reponseClaude(texte, []) : reponseGemini(texte));
const TONS = { lectures: Array.from({ length: 8 }, (_, i) => ({ reponse: i + 1, ton: "reserve", motif: "delais", phrase: 2, mots: "délais sont longs" })) };

type Essai = { banc: Banc; admin: Visiteur; id: string };
async function preparer(t: TestContext, { refuser = () => false, reglages = {}, variables = {} }: { refuser?: (a: Appel) => boolean; reglages?: object; variables?: Record<string, string> } = {}): Promise<Essai> {
  const banc = await demarrer({ sentiment: true, variables: { TACHES_PAR_MOTEUR: "10", ...variables } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer();
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  const { id } = (await admin.poster("/api/clients", { nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: [], questions: ["Quel menuisier choisir à Dijon ?"] })).corps;
  banc.repondreAvec((a) => {
    if (a.hote === "tessandrel.example") return a.chemin === "/" ? { texte: SITE, entetes: { "content-type": "text/html" } } : { statut: 404, texte: "" };
    if (refuser(a)) return { statut: 401, json: { error: { type: "authentication_error", message: "invalid" } } };
    if (deTon(a)) return { json: rendre(a.hote, JSON.stringify(TONS)) };
    if (deVerification(a)) return { json: rendre(a.hote, JSON.stringify({ contradictions: [{ phrase: 1, passage: 1 }] })) };
    return trois(TEXTE)(a);
  });
  await admin.poster(`/api/clients/${id}/releves`);
  await banc.passer();
  await admin.envoyer("PATCH", "/api/reglages", reglages);
  return { banc, admin, id };
}
const sentiment = async ({ admin, id }: Essai): Promise<VueSentiment> => (await admin.lire(`/api/clients/${id}/sentiment`)).corps;
const affirmations = async ({ admin, id }: Essai): Promise<VueAffirmations> => (await admin.lire(`/api/clients/${id}/affirmations`)).corps;

describe("Du relevé à l'écran", () => {
  it("lit neuf réponses en deux appels, compare une phrase au site, et ne recommence pas", async (t) => {
    const e = await preparer(t);
    const avant = await sentiment(e);
    assert.deepEqual([avant.n, avant.attente, avant.arret, e.banc.appels.filter(deTon).length], [9, 9, null, 0], "le relevé passe d'abord");
    for (let i = 0; i < 8; i++) await e.banc.passer();
    const [tons, verifications] = [e.banc.appels.filter(deTon), e.banc.appels.filter(deVerification)];
    assert.deepEqual([tons.length, verifications.length], [2, 1]);
    assert.equal(tons[0]!.hote, "api.anthropic.com", "à prix égal, Claude Haiku passe devant");
    assert.equal(tons[0]!.corps.model, "claude-haiku-5-5");
    assert.deepEqual([tons[0]!.corps.tools, tons[0]!.corps.max_tokens], [undefined, 2048], "ni recherche web, ni longue réponse");

    const v = await sentiment(e);
    assert.deepEqual([v.attente, Object.values(v.moteurs).reduce((s, m) => s + m!.reserve, 0)], [0, 9]);
    assert.deepEqual(v.reproches, [{ motif: "delais", n: 9, mots: ["délais sont longs"] }]);
    assert.equal(v.phrases[0]!.phrase, "Ses délais sont longs.");

    const a = await affirmations(e);
    assert.deepEqual([a.n, a.verifiees, a.attente, a.lignes.length], [9, 1, 0, 1]);
    const [l] = a.lignes;
    assert.match(l!.phrase, /fondée en 1995/);
    assert.deepEqual([l!.preuve, l!.url, l!.k, l!.ecartee], ["Fondée en 1987 à Dijon par la famille Tessandrel.", "https://tessandrel.example/", 9, false]);

    const plan = (await e.admin.lire(`/api/clients/${e.id}/plan`)).corps as VuePlan;
    assert.deepEqual(plan.lignes.filter((x) => x.axe === "reputation").map((x) => x.cle), ["affirmations:site", "reproche:delais"]);

    assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${e.id}/affirmations/${l!.id}`, { ecartee: true })).statut, 200);
    assert.equal((await affirmations(e)).lignes[0]!.ecartee, true);
    const d = (await e.admin.lire("/api/depenses")).corps as VueDepenses;
    assert.ok(d.total > 0);
    const { cout } = (await e.banc.db.prepare("SELECT SUM(cout_micro) AS cout FROM depenses WHERE profil = 'sentiment'").first<{ cout: number }>())!;
    // Le faux moteur déclare 14 000 jetons lus et 700 écrits à chaque appel.
    assert.equal(cout, 3 * (14_000 * 0.1 + 700 * 0.5));
  });

  it("n'envoie rien quand l'agence l'a coupé, et le dit", async (t) => {
    const e = await preparer(t, { reglages: { sentiment: false } });
    for (let i = 0; i < 3; i++) await e.banc.passer();
    assert.equal(e.banc.appels.filter(deTon).length, 0);
    assert.equal((await sentiment(e)).arret, "coupee");
  });

  it("s'arrête au plafond général et à celui du site", async (t) => {
    const e = await preparer(t, { reglages: { plafond: 0 } });
    for (let i = 0; i < 3; i++) await e.banc.passer();
    assert.equal((await sentiment(e)).arret, "plafond");
    await e.admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
    await e.banc.db.prepare("UPDATE clients SET plafond_micro = (SELECT SUM(cout_micro) + 10 FROM depenses)").run();
    await e.banc.passer();
    assert.equal(e.banc.appels.filter(deTon).length, 0, "dix millionièmes ne suffisent pas à un appel");
    assert.equal((await e.banc.db.prepare("SELECT MAX(ton_essais) AS n FROM reponses").first<{ n: number }>())!.n, 0, "l'essai ne compte pas");
  });

  it("passe au modèle suivant quand une clé est refusée, puis se met en pause si aucune ne marche", async (t) => {
    const e = await preparer(t, { refuser: (a) => deTon(a) && a.hote === "api.anthropic.com" });
    await e.banc.passer();
    assert.deepEqual(e.banc.appels.filter(deTon).map((a) => a.hote).slice(0, 2)[0], "api.anthropic.com");
    assert.ok((await sentiment(e)).attente <= 1);
    e.banc.appels.length = 0;
    e.banc.repondreAvec(() => ({ statut: 401, json: { error: { type: "authentication_error", message: "invalid" } } }));
    await e.banc.db.prepare("UPDATE reponses SET ton = NULL, ton_motif = NULL, ton_phrase = NULL, ton_essais = 0").run();
    await e.banc.passer();
    assert.equal(e.banc.appels.length, 3);
    await e.banc.passer();
    assert.equal(e.banc.appels.length, 3, "aucun nouvel essai pendant la pause");
  });

  it("abandonne une réponse après deux lectures illisibles", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec((a) => ({ json: rendre(a.hote, "Je ne peux pas.") }));
    e.banc.appels.length = 0;
    for (let i = 0; i < 6; i++) await e.banc.passer();
    assert.equal(e.banc.appels.length, 4, "huit réponses deux fois, puis la neuvième deux fois");
    assert.equal((await sentiment(e)).attente, 0);
  });

  it("ne lit jamais une réponse de Gemini appuyée sur Google", async (t) => {
    const e = await preparer(t);
    await e.banc.db.prepare("UPDATE reponses SET recherche = 1 WHERE moteur = 'gemini'").run();
    await e.banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1").run();
    for (let i = 0; i < 4; i++) await e.banc.passer();
    assert.equal((await e.banc.db.prepare("SELECT COUNT(*) AS n FROM reponses WHERE moteur = 'gemini' AND (ton IS NOT NULL OR ton_essais > 0)").first<{ n: number }>())!.n, 0);
    assert.deepEqual([(await sentiment(e)).exclues, (await sentiment(e)).attente], [3, 0]);
  });

  it("ne signale aucune erreur quand le site ne se lit pas", async (t) => {
    const e = await preparer(t);
    const suite = e.banc;
    suite.repondreAvec((a) => (a.hote === "tessandrel.example" ? { statut: 500, texte: "" } : { json: rendre(a.hote, JSON.stringify(TONS)) }));
    for (let i = 0; i < 6; i++) await suite.passer();
    const a = await affirmations(e);
    assert.deepEqual([suite.appels.filter(deVerification).length, a.lignes.length, a.site!.passages], [0, 0, 0]);
  });
});
