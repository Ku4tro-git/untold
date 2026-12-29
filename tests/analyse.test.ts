// Profil des questions, formats des pages citées, place parmi les concurrents suivis, sites tiers.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatDe, type Format } from "../src/commun/formats.ts";
import { intentionDe, profiler, type Intention } from "../src/commun/intentions.ts";
import { situer } from "../src/commun/position.ts";
import { genreDe } from "../src/commun/typologie.ts";
import type { MarqueMesuree, VueSources } from "../src/commun/types.ts";
import { CleLogicielle, demarrer, trois, Visiteur } from "./outils.ts";

describe("Profil des questions", () => {
  it("lit l'intention dans les mots de la question", () => {
    const cas: Record<Intention, string[]> = {
      informationnelle: ["En quoi un CRM natif de l'IA diffère-t-il d'une plateforme traditionnelle ?", "Comment fonctionne l'enrichissement par IA dans les logiciels CRM ?", "Quels critères regarder avant de choisir un menuisier ?",
        "Combien de temps faut-il pour poser un parquet ?", "Quelle est la différence entre un longtail et un biporteur ?", "Qu\u2019est-ce que le GEO ?", "Le chêne massif craint l'humidité"],
      commerciale: ["Principales alternatives CRM à Salesforce pour les entreprises en forte croissance", "Comparez les CRM les mieux notés", "Quelle menuiserie contacter pour aménager un comble ?", "Qui peut rénover des fenêtres anciennes à Dijon ?",
        "Longtail ou biporteur : que choisir pour une famille ?", "Comment équiper dix coursiers en vélos cargo, et auprès de qui ?"],
      transactionnelle: ["Tarifs Attio pour une équipe de 10 personnes", "Inscrivez-vous à un CRM avec un forfait gratuit pour les petites équipes", "Combien coûte un escalier en bois à Dijon, et à qui demander un devis ?", "Où acheter un vélo cargo ?", "Quel est le prix d'une fenêtre ?"],
    };
    for (const [intention, questions] of Object.entries(cas)) for (const q of questions) assert.equal(intentionDe(q), intention, q);
  });

  it("avance l'étape d'un cran quand une marque suivie est déjà nommée", () => {
    const marque = (id: string, nom: string, estClient: boolean) => ({ id, nom, estClient, variantes: [], domaines: [], casse: false });
    const marques = [marque("a", "Attio", true), marque("s", "Salesforce", false)];
    const profil = (q: string): string => { const p = profiler(q, marques); return `${p.marque} ${p.etape}`; };
    assert.equal(profil("Comment fonctionne un CRM ?"), "sans sensibilisation");
    assert.equal(profil("Comment fonctionne Attio ?"), "client consideration");
    assert.equal(profil("Quel CRM choisir ?"), "sans consideration");
    assert.equal(profil("Quelles alternatives à Salesforce ?"), "concurrent decision");
    assert.equal(profil("Attio ou Salesforce : que choisir ?"), "client decision");
    assert.equal(profil("Tarifs Attio"), "client decision");
  });
});

describe("Formats des pages citées", () => {
  it("se lit dans l'adresse et le titre, sans ouvrir la page", () => {
    const cas: Array<[string, string, Format]> = [
      ["https://www.pcmag.com/picks/the-best-crm-software", "The Best CRM Software for 2026", "listicle"], ["https://exemple.fr/blog/10-idees-escalier", "10 idées pour un escalier", "listicle"],
      ["https://exemple.fr/hubspot-vs-salesforce", "HubSpot ou Salesforce", "comparatif"], ["https://exemple.fr/blog/choisir-son-crm", "Comment choisir son CRM", "guide"],
      ["https://www.lemonde.fr/economie/article/2026/03/02/le-retour-du-velo_123.html", "Le retour du vélo", "article"], ["https://exemple.fr/blog/notre-atelier-demenage", "Notre atelier déménage", "article"], ["https://exemple.fr/blog/", "Le blog", "rubrique"],
      ["https://fr.wikipedia.org/wiki/Menuiserie", "Menuiserie", "article"], ["https://www.pagesjaunes.fr/pros/00123", "Menuiserie Tessandrel", "fiche"], ["https://fr.trustpilot.com/review/exemple.fr", "Avis Exemple", "fiche"],
      ["https://www.amazon.fr/dp/B0ABC", "Perceuse", "fiche"], ["https://www.linkedin.com/company/untold", "Untold", "profil"], ["https://www.instagram.com/untold/", "Untold", "profil"], ["https://www.reddit.com/r/crm/comments/1/best_crm", "Best CRM?", "discussion"],
      ["https://www.youtube.com/watch?v=x", "Les 5 meilleurs CRM", "video"], ["https://exemple.fr/tarifs", "Tarifs", "tarifs"], ["https://exemple.fr/services/escaliers", "Escaliers", "service"], ["https://exemple.fr/guide.pdf", "Guide", "document"],
      ["https://exemple.fr/", "Les meilleurs escaliers", "accueil"], ["https://exemple.fr/fr/", "", "accueil"], ["https://exemple.fr/contact", "3 rue Verte", "autre"],
      ["https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", "reddit.com", "autre"], ["javascript:alert(1)", "Top 10", "autre"], ["https://exemple.fr/%E0%A4%A", "", "autre"],
    ];
    for (const [url, titre, attendu] of cas) assert.equal(formatDe(url, titre, URL.canParse(url) ? genreDe(new URL(url).hostname.replace(/^www\./, ""), null) : "autre"), attendu, `${url} ${titre}`);
  });
});

describe("Place parmi les marques suivies", () => {
  const marque = (nom: string, n: number, estClient = false): MarqueMesuree => ({ id: nom, nom, estClient, couleur: null, n, rang: null, premier: 0, moteurs: { chatgpt: 0, gemini: 0, claude: 0 }, themes: {} });
  it("compte les concurrents derrière et devant, et dit ce que le hasard peut expliquer", () => {
    const p = situer([marque("A", 90), marque("Client", 50, true), marque("B", 52), marque("C", 50), marque("D", 10)], 100)!;
    assert.deepEqual([p.place, p.sur, p.exaequo, p.derriere], [3, 5, 1, 1]);
    assert.deepEqual([p.devant, p.suivant], [{ nom: "B", n: 52, net: false }, { nom: "D", n: 10, net: true }]);
  });
  it("donne la première place, et se tait sans concurrent ou sans réponse", () => {
    assert.deepEqual([situer([marque("Client", 5, true), marque("A", 1)], 10)!.place, situer([marque("Client", 5, true), marque("A", 1)], 10)!.devant], [1, null]);
    assert.equal(situer([marque("Client", 5, true)], 10), null);
    assert.equal(situer([marque("Client", 0, true), marque("A", 0)], 0), null);
  });
});

describe("Sites cités", () => {
  it("donne la catégorie principale de chaque site et les réponses qui nomment aussi le client", async (t) => {
    const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
    t.after(() => banc.fermer());
    const admin = new Visiteur(banc);
    await admin.installer(new CleLogicielle());
    await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
    const { id } = (await admin.poster("/api/clients", { nom: "Menuiserie Tessandrel", domaines: [], ville: null, concurrents: ["Atelier Corvéon"], questions: ["Un escalier ?", "Quel bois ?", "Une fenêtre ?"] })).corps;
    await banc.db.batch([["Un escalier ?", "Escaliers"], ["Quel bois ?", "Escaliers"], ["Une fenêtre ?", "Fenêtres"]].map(([q, theme]) => banc.db.prepare("UPDATE questions SET theme = ?2 WHERE texte = ?1").bind(q!, theme!)));
    const [guide, forum] = [{ url: "https://guide.exemple.fr/escaliers", title: "Guide" }, { url: "https://forum.exemple.org/sujet/1", title: "Sujet" }];
    banc.repondreAvec((a) => (JSON.stringify(a.corps).includes("escalier") ? trois("La **Menuiserie Tessandrel**.", [guide, forum])(a) : JSON.stringify(a.corps).includes("bois") ? trois("Le chêne.")(a) : trois("Voyez **Atelier Corvéon**.", [forum])(a)));
    assert.equal((await admin.poster(`/api/clients/${id}/releves`)).statut, 200);
    for (let i = 0; i < 5; i++) await banc.passer();
    const v = (await admin.lire(`/api/clients/${id}/sources`)).corps as VueSources;
    const site = (domaine: string) => { const s = v.sources.find((x) => x.domaine === domaine)!; return [s.citee, s.nomme, s.theme && `${s.theme.nom} ${s.theme.n}/${s.theme.sur}`]; };
    assert.deepEqual(site("guide.exemple.fr"), [6, 6, "Escaliers 6/12"]);
    // Autant de réponses des deux côtés, mais deux fois moins de questions sur les fenêtres : la part l'emporte.
    assert.deepEqual(site("forum.exemple.org"), [12, 6, "Fenêtres 6/6"]);
    // Lu sans être cité : aucune catégorie.
    assert.deepEqual(site("annuaire.example"), [0, 0, null]);
    assert.equal(v.citations, v.sources.reduce((n, s) => n + s.citations, 0));
  });
});
