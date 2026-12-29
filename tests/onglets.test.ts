// Les onglets d'un site : calculs, filtres communs, projets de plusieurs sites et lecture de robots.txt.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { arcs, remplir, tracer, type Point } from "../src/commun/lissage.ts";
import { compterMots, contientAnnee, contientMot, motsDe } from "../src/commun/mots.ts";
import { lireRobots, peutLire, reglesDe, ROBOTS } from "../src/commun/robots.ts";
import type { ControleAcces, FicheClient, LigneClient, Pointage, VueRecherches, VueSources, VueVerbatims } from "../src/commun/types.ts";
import { genreDe } from "../src/commun/typologie.ts";
import { cadrer, listerReleves, REPONSES_LUES } from "../src/serveur/vues.ts";
import { questionsSansClient, resumer } from "../src/interface/synthese.ts";
import { CleLogicielle, demarrer, reponseClaude, reponseGemini, reponseOpenai, Visiteur, type Appel, type Banc, type FauxMoteur } from "./outils.ts";

describe("Courbe lissée", () => {
  const points: Point[] = [[0, 40], [10, 10], [20, 10], [30, 90], [40, 85], [50, 0]];

  it("passe par chaque valeur mesurée et ne dépasse jamais les deux qui l'encadrent", () => {
    const liste = arcs(points);
    assert.deepEqual(liste.map((a) => a[2]), points.slice(1));
    liste.forEach(([p1, p2, fin], i) => {
      const debut = points[i]!;
      const [bas, haut] = [Math.min(debut[1], fin[1]), Math.max(debut[1], fin[1])];
      for (let t = 0; t <= 1; t += 0.02) {
        const y = (1 - t) ** 3 * debut[1] + 3 * (1 - t) ** 2 * t * p1[1] + 3 * (1 - t) * t ** 2 * p2[1] + t ** 3 * fin[1];
        assert.ok(y >= bas - 1e-6 && y <= haut + 1e-6, `${y} entre ${bas} et ${haut}`);
      }
    });
  });

  it("garde plate une ligne plate, et droite une ligne de deux points", () => {
    assert.ok(arcs([[0, 5], [10, 5], [20, 5]]).every((a) => a.every(([, y]) => y === 5)));
    const [[p1, p2]] = arcs([[0, 0], [30, 30]]) as [[Point, Point, Point]];
    assert.deepEqual([p1, p2], [[10, 10], [20, 20]]);
    assert.deepEqual([tracer([]), tracer([[1, 2]]), remplir([[0, 1]], [[0, 0]])], ["", "M1.0 2.0", ""]);
  });

  it("ferme la bande de marge sur son point de départ", () => {
    const bande = remplir([[0, 0], [10, 2], [20, 1]], [[0, 8], [10, 9], [20, 7]]);
    assert.match(bande, /^M0\.0 0\.0C.*20\.0 1\.0L20\.0 7\.0C.*0\.0 8\.0Z$/);
  });
});

describe("Lecture de robots.txt", () => {
  const FICHIER = [
    "\uFEFF# Tout le monde", "User-agent: *", "Disallow: /prive", "Allow: /prive/public", "", "user-agent: GPTBot", "User-Agent: ClaudeBot # deux robots", "Disallow: /",
    "", "User-agent: Claude-SearchBot", "Disallow:", "Sitemap: https://a.example/plan.xml", "n'importe quoi",
  ].join("\r\n");
  const robots = lireRobots(FICHIER);

  it("suit le groupe qui nomme le robot, sinon le groupe général", () => {
    assert.deepEqual(["GPTBot", "ClaudeBot", "Claude-SearchBot", "OAI-SearchBot"].map((r) => peutLire(robots, r, "/")), [false, false, true, true]);
    assert.deepEqual(["GPTBot", "OAI-SearchBot"].map((r) => reglesDe(robots, r).nomme), [true, false]);
    assert.deepEqual(robots.plans, ["https://a.example/plan.xml"]);
  });

  it("retient la règle la plus longue, et l'autorisation à longueur égale", () => {
    assert.deepEqual(["/prive/x", "/prive/public/y", "/autre"].map((c) => peutLire(robots, "Googlebot", c)), [false, true, true]);
    const egal = lireRobots("User-agent: *\nDisallow: /page\nAllow: /page");
    assert.equal(peutLire(egal, "GPTBot", "/page"), true);
  });

  it("comprend l'étoile et le dollar, sans prendre un préfixe pour un robot", () => {
    const r = lireRobots("User-agent: Google\nDisallow: /\n\nUser-agent: *\nDisallow: /*.pdf$\nDisallow: /a*b");
    assert.deepEqual(["/doc.pdf", "/doc.pdf?x=1", "/a/c/b/d", "/ac", "/"].map((c) => peutLire(r, "Googlebot", c)), [false, true, false, true, true]);
    assert.equal(peutLire(lireRobots("User-agent: *\nDisallow: /*"), "GPTBot", "/"), false);
  });

  it("laisse tout ouvert sans règle, et survit à un fichier absurde", () => {
    assert.equal(peutLire(lireRobots(""), "GPTBot", "/"), true);
    assert.equal(peutLire(lireRobots("Disallow: /\nUser-agent"), "GPTBot", "/"), true);
    assert.equal(peutLire(lireRobots(`User-agent: *\nDisallow: /${"*a".repeat(5000)}$`), "GPTBot", `/${"a".repeat(5000)}b`), true);
  });
});

describe("Lecture de robots.txt, cas relevés à la relecture", () => {
  const permis = (texte: string, robot: string, chemin = "/x"): boolean => peutLire(lireRobots(texte), robot, chemin);

  it("ignore la version d'un robot, et ce qui s'intercale entre deux noms", () => {
    assert.equal(permis("User-agent: GPTBot/1.1\nDisallow: /", "GPTBot"), false);
    assert.equal(permis("User-agent: GPTBot\nCrawl-delay: 2\nSitemap: https://a.example/p.xml\nUser-agent: ClaudeBot\nDisallow: /", "GPTBot"), false);
    assert.equal(permis("User-agent: * # tous\nDisallow: /", "GPTBot"), false);
    assert.equal(permis("User-agent: GPTBot\nDisallow:\nUser-agent: ClaudeBot\nDisallow: /", "GPTBot"), true, "une règle vide ferme l'en-tête du groupe");
  });

  it("lit un fichier long jusqu'au bout, et une ligne sans fin sans s'y perdre", () => {
    assert.equal(permis(`${"# ligne\n".repeat(20_000)}User-agent: GPTBot\nDisallow: /`, "GPTBot"), false);
    const debut = performance.now();
    lireRobots(`User-agent: *\nDisallow: a${" ".repeat(400_000)}b`);
    lireRobots(`${"#".repeat(400_000)}\u2028`);
    assert.ok(performance.now() - debut < 200, `${performance.now() - debut} ms`);
  });
});

describe("Mots et genres de sites", () => {
  it("compte les mots que le moteur ajoute à la question, une fois par recherche", () => {
    const connus = "Quel menuisier choisir à Dijon pour un escalier ?";
    const mots = compterMots([{ texte: "menuiserie escaliers Dijon avis avis", n: 3, connus }, { texte: "prix escalier avis 2026", n: 1, connus }]);
    assert.deepEqual(mots.map((m) => [m.mot, m.n]), [["avis", 4], ["2026", 1], ["prix", 1]]);
    assert.deepEqual(motsDe("Aménager l'escalier en Côte-d'Or, 12 m2").map((m) => m.mot), ["Aménager", "escalier", "Côte-d'Or", "m2"]);
    assert.ok(contientMot("Des Escaliers en bois", "escalier") && !contientMot("escaladeur", "escalier"));
    assert.deepEqual(["avis 2026", "réf 120261", "2026-2027"].map(contientAnnee), [true, false, true]);
  });

  it("range un site par sa marque d'abord, puis par ce qu'on sait de son domaine, et avoue ne pas savoir", () => {
    const cas: Array<[string, { estClient: boolean } | null, string]> = [
      ["reddit.com", { estClient: true }, "client"], ["avis-chantiers.example", { estClient: false }, "concurrent"], ["fr.trustpilot.com", null, "avis"], ["old.reddit.com", null, "social"],
      ["fr.wikipedia.org", null, "reference"], ["dijon.fr", null, "autre"], ["annuaire-artisans.example", null, "avis"], ["journal-des-pme.example", null, "presse"], ["culture.gouv.fr", null, "reference"], ["faux-amazon.fr.example", null, "autre"],
    ];
    for (const [domaine, marque, genre] of cas) assert.equal(genreDe(domaine, marque), genre, domaine);
  });
});

const CORVEON = "Atelier Corvéon";
type Essai = { banc: Banc; admin: Visiteur; id: string };
const creer = async (admin: Visiteur, plus: object = {}): Promise<string> => (await admin.poster("/api/clients", {
  nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: [CORVEON], questions: ["Quel menuisier choisir à Dijon pour un escalier ?"], ...plus,
})).corps.id;
async function preparer(t: TestContext): Promise<Essai> {
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  return { banc, admin, id: await creer(admin) };
}
async function relever({ banc, admin, id }: Essai): Promise<void> {
  assert.equal((await admin.poster(`/api/clients/${id}/releves`)).statut, 200);
  for (let i = 0; i < 6; i++) await banc.passer();
}

const ANNUAIRE = { url: "https://annuaire-artisans.example/dijon", title: "Annuaire" };
const SITE = { url: "https://www.tessandrel.example/escaliers", title: "Escaliers" };
const JOURNAL = { url: "https://gazette.example/top", title: "Gazette" };
/** Sur l'escalier, le client est nommé et cité. Sur la fenêtre, seul le concurrent l'est. */
const selonLaQuestion = (liensFenetre = [ANNUAIRE]): FauxMoteur => ({ hote, corps }: Appel) => {
  const fenetre = JSON.stringify(corps).includes("fenêtre");
  const texte = fenetre ? `Voyez **${CORVEON}**.` : `La **Menuiserie Tessandrel**, atelier familial, puis **${CORVEON}**.`;
  const liens = fenetre ? liensFenetre : [SITE, ANNUAIRE];
  if (hote === "api.openai.com") return { json: reponseOpenai(texte, liens, fenetre ? ["fenêtre bois dijon avis"] : ["escalier dijon avis 2026", "prix escalier"]) };
  return { json: hote === "api.anthropic.com" ? reponseClaude(texte, liens) : reponseGemini(texte) };
};
async function mesurer(t: TestContext): Promise<Essai> {
  const e = await preparer(t);
  await e.admin.poster(`/api/clients/${e.id}/questions`, { textes: ["Qui peut remplacer une fenêtre à Dijon ?"], theme: "Fenêtres" });
  e.banc.repondreAvec(selonLaQuestion());
  await relever(e);
  return e;
}
const lire = async <T>({ admin, id }: Essai, vue: string): Promise<T> => {
  const { statut, corps } = await admin.lire(`/api/clients/${id}/${vue}`);
  assert.equal(statut, 200, `${vue} : ${JSON.stringify(corps)}`);
  return corps as T;
};

describe("Onglets d'un site", () => {
  it("dresse un bilan par moteur, et le même total que les marques", async (t) => {
    const e = await mesurer(t);
    const p = await lire<Pointage>(e, "pointage");
    assert.deepEqual(p.total, { n: 18, nomme: 9, cite: 6, citables: 12, rang: 1, premier: 9, voix: [9, 27] });
    assert.deepEqual(p.parMoteur.gemini, { n: 6, nomme: 3, cite: 0, citables: 0, rang: 1, premier: 3, voix: [3, 9] });
    const corveon = p.marques.find((m) => m.nom === CORVEON)!;
    assert.deepEqual([corveon.n, corveon.premier, corveon.moteurs, corveon.themes], [18, 9, { chatgpt: 6, gemini: 6, claude: 6 }, { "": 9, "Fenêtres": 9 }]);
    assert.deepEqual(p.geo!.marques.map((m) => [m.nom, m.n, m.premier, m.moteurs.claude]), [[CORVEON, 18, 9, 6], ["Menuiserie Tessandrel", 9, 9, 3]]);
    assert.deepEqual(resumer(p, "dernier"), [
      "Sur 18\u00A0réponses, 9 nomment Menuiserie Tessandrel, soit 50\u00A0%.",
      "Atelier Corvéon passe devant, avec 18\u00A0réponses.", "Son site est cité dans 50\u00A0% des réponses données avec une recherche web.",
    ]);
    assert.deepEqual(questionsSansClient(p).map((q) => q.theme), ["Fenêtres"]);
  });

  it("filtre chaque onglet par thème, et refuse un thème que personne n'a créé", async (t) => {
    const e = await mesurer(t);
    const fenetres = `theme=${encodeURIComponent("Fenêtres")}`;
    const p = await lire<Pointage>(e, `pointage?${fenetres}`);
    assert.deepEqual([p.total.n, p.total.nomme, p.questions.length, p.evolution[0]!.n], [9, 0, 1, 9]);
    assert.deepEqual(resumer(p, "dernier")[0], "Aucune des 9 réponses ne nomme Menuiserie Tessandrel.");
    assert.equal((await lire<Pointage>(e, "pointage?theme=")).total.nomme, 9, "un thème vide vise les questions sans thème");
    assert.deepEqual((await lire<VueSources>(e, `sources?${fenetres}`)).sources.map((s) => s.domaine), ["annuaire-artisans.example", "annuaire.example"]);
    assert.equal((await lire<VueRecherches>(e, `recherches?${fenetres}`)).lignes.length, 2);
    assert.equal((await lire<VueVerbatims>(e, `verbatims?${fenetres}`)).n, 0);
    assert.equal((await lire<{ lignes: unknown[] }>(e, `export?${fenetres}`)).lignes.length, 9);
    assert.equal((await lire<unknown[]>(e, `pages?domaine=tessandrel.example&${fenetres}`)).length, 0);
    for (const vue of ["pointage", "sources", "recherches", "verbatims", "export"]) {
      assert.equal((await e.admin.lire(`/api/clients/${e.id}/${vue}?theme=inconnu`)).statut, 422, vue);
    }
    const { n } = (await e.banc.db.prepare("SELECT COUNT(*) AS n FROM vues WHERE cle LIKE '%inconnu%'").first<{ n: number }>())!;
    assert.equal(n, 0);
  });

  it("classe les sources, et dit lesquelles sont nouvelles ou disparues", async (t) => {
    const e = await mesurer(t);
    const premier = await lire<VueSources>(e, "sources");
    assert.ok(premier.sources.every((s) => s.avant === null), "sans relevé d'avant, pas d'évolution");
    e.banc.repondreAvec(selonLaQuestion([JOURNAL]));
    await relever(e);
    const v = await lire<VueSources>(e, "sources");
    const site = (domaine: string) => v.sources.find((s) => s.domaine === domaine)!;
    assert.deepEqual([v.n, v.citables, v.citablesAvant, v.citations, v.moteurs], [18, 12, 12, 18, ["chatgpt", "claude"]]);
    assert.deepEqual([site("annuaire-artisans.example").citee, site("annuaire-artisans.example").avant], [6, 12]);
    assert.deepEqual([site("gazette.example").avant, site("gazette.example").questions, site("gazette.example").moteurs], [0, 1, { chatgpt: 3, gemini: 0, claude: 3 }]);
    assert.deepEqual([site("tessandrel.example").marque?.estClient, site("annuaire.example").citee, site("annuaire.example").consultee], [true, 0, 12]);
    assert.deepEqual(v.pages[0]!.citee, 6);
    assert.ok(v.pages.some((p) => p.url === SITE.url && p.marque?.estClient));
    e.banc.repondreAvec(selonLaQuestion());
    await relever(e);
    assert.deepEqual((await lire<VueSources>(e, "sources")).perdus, [{ domaine: "gazette.example", avant: 6 }]);
  });

  it("relève les recherches lancées, question par question", async (t) => {
    const e = await mesurer(t);
    const v = await lire<VueRecherches>(e, "recherches");
    const [escalier, fenetre] = [v.questions.find((q) => q.theme === null)!, v.questions.find((q) => q.theme === "Fenêtres")!];
    assert.deepEqual([escalier.distinctes, escalier.lancees, escalier.reponses], [3, 9, 6]);
    assert.deepEqual([fenetre.distinctes, fenetre.lancees], [2, 6]);
    const annee = v.lignes.find((l) => l.texte === "escalier dijon avis 2026")!;
    assert.deepEqual([annee.moteur, annee.question, annee.n, annee.nomme, annee.cite], ["chatgpt", escalier.id, 3, 3, 3]);
    assert.equal(v.coupee, false);
    assert.equal(Object.values(escalier.cases).reduce((s, c) => s + c.nomme, 0), 9);
  });

  it("cite les phrases où le client est nommé", async (t) => {
    const e = await mesurer(t);
    const v = await lire<VueVerbatims>(e, "verbatims?moteur=claude");
    assert.deepEqual([v.n, v.phrases.length, v.phrases[0]!.moteur, v.phrases[0]!.rang, v.phrases[0]!.cite], [3, 3, "claude", 1, true]);
    assert.equal(v.phrases[0]!.extrait, `La Menuiserie Tessandrel, atelier familial, puis ${CORVEON}.`);
  });

  it("réserve la vérification des accès à l'agence, et tait au client les marques qu'elle n'a pas déclarées", async (t) => {
    const e = await mesurer(t);
    const jeton = await e.admin.inviter("Hélène", "client", e.id);
    const helene = new Visiteur(e.banc);
    await helene.rejoindre(jeton);
    assert.equal((await helene.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" })).statut, 403);
    for (const vue of ["pointage", "sources", "recherches", "verbatims", "acces"]) {
      const { statut, corps } = await helene.lire(`/api/clients/${e.id}/${vue}`);
      assert.equal(statut, 200, vue);
      assert.ok(!corps.geo, vue);
    }
  });
});

describe("Projets de plusieurs sites", () => {
  const sites = async (v: Visiteur): Promise<LigneClient[]> => (await v.lire("/api/clients")).corps;
  const inviter = async ({ admin, banc }: Essai, clientId: string): Promise<Visiteur> => {
    const jeton = await admin.inviter("Hélène", "client", clientId);
    const visiteur = new Visiteur(banc);
    assert.equal((await visiteur.rejoindre(jeton)).statut, 200);
    return visiteur;
  };

  it("réunit deux sites sous un projet, avec leurs domaines et leurs thèmes", async (t) => {
    const e = await preparer(t);
    const projetId = ((await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient).projet.id;
    const second = await creer(e.admin, { nom: "Tessandrel Pro", domaines: ["tessandrel-pro.example"], projetId });
    await creer(e.admin, { nom: "Autre Client", domaines: ["autre.example"] });
    await e.admin.poster(`/api/clients/${second}/questions`, { textes: ["Qui équipe des bureaux à Dijon ?"], theme: "Bureaux" });
    const lus = await sites(e.admin);
    assert.deepEqual(lus.map((l) => [l.projet.nom, l.nom, l.domaine, l.themes]), [
      ["Autre Client", "Autre Client", "autre.example", [""]], ["Menuiserie Tessandrel", "Menuiserie Tessandrel", "tessandrel.example", [""]], ["Menuiserie Tessandrel", "Tessandrel Pro", "tessandrel-pro.example", ["Bureaux", ""]],
    ]);
    assert.equal((await e.admin.poster("/api/clients", { nom: "X y", domaines: [], ville: null, concurrents: [], questions: ["Une question assez longue ?"], projetId: "inconnu" })).statut, 404);
  });

  it("ouvre à un compte client tous les sites de son projet, et aucun autre", async (t) => {
    const e = await preparer(t);
    const projetId = ((await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient).projet.id;
    const second = await creer(e.admin, { nom: "Tessandrel Pro", projetId });
    const etranger = await creer(e.admin, { nom: "Autre Client" });
    const helene = await inviter(e, e.id);
    assert.deepEqual((await sites(helene)).map((s) => s.id).sort(), [e.id, second].sort());
    for (const vue of ["pointage", "sources", "recherches", "verbatims", "acces", "avancement", "export"]) {
      assert.deepEqual([(await helene.lire(`/api/clients/${second}/${vue}`)).statut, (await helene.lire(`/api/clients/${etranger}/${vue}`)).statut], [200, 404], vue);
    }
    // Un site qui part dans un autre projet lui échappe aussitôt.
    assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${second}`, { projetId: null })).statut, 200);
    assert.equal((await helene.lire(`/api/clients/${second}/pointage`)).statut, 404);
    assert.equal((await helene.envoyer("PATCH", `/api/projets/${projetId}`, { nom: "Pris" })).statut, 403);
  });

  it("garde les accès dans leur projet quand leur site est déplacé ou supprimé", async (t) => {
    const e = await preparer(t);
    const projetId = ((await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient).projet.id;
    const second = await creer(e.admin, { nom: "Tessandrel Pro", projetId });
    const etranger = await creer(e.admin, { nom: "Autre Client" });
    const autreProjet = ((await e.admin.lire(`/api/clients/${etranger}`)).corps as FicheClient).projet.id;
    const helene = await inviter(e, e.id);
    assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { projetId: autreProjet })).statut, 200);
    assert.deepEqual((await sites(helene)).map((s) => s.id), [second], "le compte reste avec le site qui n'a pas bougé");
    // Seul site restant, avec un accès : le déplacer ouvrirait l'autre projet à ce compte.
    const refus = await e.admin.envoyer("PATCH", `/api/clients/${second}`, { projetId: autreProjet });
    assert.deepEqual([refus.statut, refus.corps.code], [409, "acces"]);
    assert.equal((await e.admin.envoyer("DELETE", `/api/clients/${e.id}`)).statut, 200);
    assert.equal((await helene.lire("/api/moi")).statut, 200);
    // Le dernier site emporte le projet et ses accès.
    assert.equal((await e.admin.envoyer("DELETE", `/api/clients/${second}`)).statut, 200);
    assert.equal((await helene.lire("/api/moi")).statut, 401);
    const { results } = await e.banc.db.prepare("SELECT id FROM projets").all<{ id: string }>();
    assert.deepEqual(results.map((r) => r.id), [autreProjet]);
  });

  it("ne laisse aucun accès suivre un site, même quand deux déplacements partent au même instant", async (t) => {
    const e = await preparer(t);
    const projetDe = async (id: string): Promise<string> => ((await e.admin.lire(`/api/clients/${id}`)).corps as FicheClient).projet.id;
    for (let i = 0; i < 6; i++) {
      const premier = await creer(e.admin, { nom: `Premier ${i}` });
      const second = await creer(e.admin, { nom: `Second ${i}`, projetId: await projetDe(premier) });
      const secret = await creer(e.admin, { nom: `Secret ${i}` });
      const helene = await inviter(e, premier);
      const [arrivee, tierce] = [await projetDe(secret), i % 2 === 0 ? await projetDe(secret) : null];
      await Promise.all([
        e.admin.envoyer("PATCH", `/api/clients/${premier}`, { projetId: arrivee }), e.admin.envoyer("PATCH", `/api/clients/${second}`, { projetId: tierce }),
      ]);
      const vus = (await sites(helene)).map((s) => s.nom);
      assert.ok(vus.length > 0 && vus.every((nom) => !nom.startsWith("Secret")), vus.join(", "));
    }
  });

  it("rattache une invitation au projet choisi, même si son premier site en est parti entre-temps", async (t) => {
    const e = await preparer(t);
    const fiche = async (id: string) => ((await e.admin.lire(`/api/clients/${id}`)).corps as FicheClient).projet;
    const { id: projetId } = await fiche(e.id);
    const second = await creer(e.admin, { nom: "Tessandrel Pro", projetId });
    const secret = await creer(e.admin, { nom: "Secret" });
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { projetId: (await fiche(secret)).id });
    const { jeton } = (await e.admin.poster("/api/equipe/invitations", { nom: "Hélène", role: "client", projetId })).corps;
    const helene = new Visiteur(e.banc);
    await helene.rejoindre(jeton);
    assert.deepEqual((await sites(helene)).map((s) => s.id), [second]);
    assert.equal((await e.admin.poster("/api/equipe/invitations", { nom: "Hélène", role: "client", projetId: "inconnu" })).statut, 404);
  });

  it("demande un administrateur pour ouvrir un site aux clients d'un autre projet, et l'écrit au journal", async (t) => {
    const e = await preparer(t);
    const projet = ((await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient).projet;
    await inviter(e, e.id);
    const autre = await creer(e.admin, { nom: "Autre Client" });
    const membre = new Visiteur(e.banc);
    await membre.rejoindre(await e.admin.inviter("Noé", "membre"), undefined, "noe@agence.example");
    const refus = await membre.envoyer("PATCH", `/api/clients/${autre}`, { projetId: projet.id });
    assert.deepEqual([refus.statut, refus.corps.code], [403, "droits"]);
    assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${autre}`, { projetId: projet.id })).statut, 200);
    const journal = JSON.stringify((await e.admin.lire("/api/journal")).corps);
    assert.match(journal, /site_deplace","cible":"Autre Client, dans Menuiserie Tessandrel/);
    // Détacher et renommer d'un même geste donne au projet neuf le nouveau nom.
    await e.admin.envoyer("PATCH", `/api/clients/${autre}`, { projetId: null, nom: "Nouveau nom" });
    assert.equal(((await e.admin.lire(`/api/clients/${autre}`)).corps as FicheClient).projet.nom, "Nouveau nom");
  });

  it("donne au projet d'un seul site le nom de ce site, et un nom à lui à partir de deux", async (t) => {
    const e = await preparer(t);
    const projet = async () => ((await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient).projet;
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { nom: "Tessandrel" });
    assert.equal((await projet()).nom, "Tessandrel");
    await creer(e.admin, { nom: "Tessandrel Pro", projetId: (await projet()).id });
    assert.equal((await e.admin.envoyer("PATCH", `/api/projets/${(await projet()).id}`, { nom: "Groupe Tessandrel" })).statut, 200);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}`, { nom: "Menuiserie" });
    assert.equal((await projet()).nom, "Groupe Tessandrel");
    assert.equal((await e.admin.envoyer("PATCH", "/api/projets/inconnu", { nom: "Personne" })).statut, 404);
  });
});

describe("Accès des robots", () => {
  /** Sert les fichiers d'un site fictif, et note les adresses demandées. */
  const site = (e: Essai, pages: Record<string, { statut?: number; texte?: string; vers?: string; type?: string }>): void => e.banc.repondreAvec(({ hote, chemin }) => {
    const page = pages[`${hote}${chemin}`];
    return { statut: page?.statut ?? (page?.vers ? 301 : page ? 200 : 404), texte: page?.texte ?? "", entetes: { "content-type": page?.type ?? "text/plain", ...(page?.vers && { location: page.vers }) } };
  });
  const verifier = async (e: Essai): Promise<ControleAcces> => (await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "tessandrel.example" })).corps;

  it("dit quel robot est bloqué, suit une redirection vers www et garde le résultat", async (t) => {
    const e = await preparer(t);
    site(e, {
      "tessandrel.example/robots.txt": { vers: "https://www.tessandrel.example/robots.txt" },
      "www.tessandrel.example/robots.txt": { texte: "User-agent: OAI-SearchBot\nDisallow: /\nSitemap: https://www.tessandrel.example/plan.xml" },
      "tessandrel.example/llms.txt": { texte: "# Tessandrel" },
    });
    const c = await verifier(e);
    assert.deepEqual([c.robots, c.llms, c.plans, c.regles.length], ["lu", true, ["https://www.tessandrel.example/plan.xml"], ROBOTS.length]);
    assert.deepEqual(c.regles.filter((r) => !r.permis), [{ robot: "OAI-SearchBot", permis: false, accueil: false, nomme: true, interdits: 1 }]);
    assert.deepEqual((await lire<{ controle: ControleAcces }>(e, "acces")).controle, c);
  });

  it("n'appelle que le domaine de la fiche, sans suivre une redirection qui en sort ou quitte HTTPS", async (t) => {
    const e = await preparer(t);
    const demande = await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "169.254.169.254" });
    assert.equal(demande.statut, 422);
    assert.equal((await e.admin.poster(`/api/clients/${e.id}/acces`, { domaine: "autre.example" })).statut, 422);
    for (const vers of ["https://ailleurs.example/robots.txt", "http://tessandrel.example/robots.txt", "https://tessandrel.example:8443/robots.txt", "https://a:b@tessandrel.example/", "https://faux-tessandrel.example/", "file:///etc/passwd"]) {
      site(e, { "tessandrel.example/robots.txt": { vers } });
      e.banc.appels.length = 0;
      const c = await verifier(e);
      const hote = URL.canParse(vers) ? new URL(vers).hostname : "";
      const dehors = hote !== "" && hote !== "tessandrel.example";
      assert.deepEqual([c.robots, c.vers, c.regles], [dehors ? "ailleurs" : "illisible", dehors ? hote : null, []], vers);
      assert.deepEqual(e.banc.appels.map((a) => `${a.hote}${a.chemin}`).sort(), ["tessandrel.example/llms.txt", "tessandrel.example/robots.txt"], vers);
    }
    // Une boucle s'arrête d'elle-même.
    site(e, { "tessandrel.example/robots.txt": { vers: "/robots.txt" } });
    e.banc.appels.length = 0;
    assert.equal((await verifier(e)).robots, "illisible");
    assert.ok(e.banc.appels.length <= 5, `${e.banc.appels.length}`);
  });

  it("distingue un fichier absent, une page d'erreur déguisée et un serveur en panne", async (t) => {
    const e = await preparer(t);
    site(e, {});
    const absent = await verifier(e);
    assert.deepEqual([absent.robots, absent.regles.every((r) => r.permis)], ["absent", true]);
    site(e, { "tessandrel.example/robots.txt": { texte: "<!DOCTYPE html><p>Oups</p>", type: "text/html" }, "tessandrel.example/llms.txt": { texte: "<html></html>", type: "text/html" } });
    const deguise = await verifier(e);
    assert.deepEqual([deguise.robots, deguise.llms], ["absent", false]);
    site(e, { "tessandrel.example/robots.txt": { statut: 503 } });
    const panne = await verifier(e);
    assert.deepEqual([panne.robots, panne.statut, panne.regles], ["illisible", 503, []]);
  });

  it("sépare la page d'accueil du reste, lit de vraies règles servies en text/html et oublie une ligne coupée", async (t) => {
    const e = await preparer(t);
    site(e, { "tessandrel.example/robots.txt": { texte: "User-agent: *\nDisallow: /\nAllow: /$", type: "text/html" } });
    const accueil = await verifier(e);
    assert.equal(accueil.robots, "lu");
    assert.ok(accueil.regles.every((r) => !r.permis && r.accueil));
    // Coupé juste après "Disallow: /", ce fichier fermerait tout le site.
    const DEBUT = "User-agent: *\n";
    const FIN = "Disallow: /";
    site(e, { "tessandrel.example/robots.txt": { texte: `${DEBUT}#${"x".repeat(512_000 - DEBUT.length - FIN.length - 2)}\n${FIN}prive\n` } });
    assert.ok((await verifier(e)).regles.every((r) => r.permis));
  });

  it("coupe un fichier démesuré au lieu de le lire en entier", async (t) => {
    const e = await preparer(t);
    site(e, { "tessandrel.example/robots.txt": { texte: `User-agent: GPTBot\nDisallow: /\n${"# remplissage\n".repeat(100_000)}User-agent: ClaudeBot\nDisallow: /\n` } });
    const c = await verifier(e);
    assert.deepEqual(c.regles.filter((r) => !r.permis).map((r) => r.robot), ["GPTBot"]);
  });

  it("oublie le contrôle d'un domaine retiré de la fiche", async (t) => {
    const e = await preparer(t);
    site(e, {});
    await verifier(e);
    const { marques } = (await e.admin.lire(`/api/clients/${e.id}`)).corps as FicheClient;
    const cliente = marques.find((m) => m.estClient)!;
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${cliente.id}`, { nom: cliente.nom, variantes: [], domaines: ["nouveau.example"], casse: false });
    const { corps } = await e.admin.lire(`/api/clients/${e.id}/acces`);
    assert.deepEqual([corps.domaines, corps.controle], [["nouveau.example"], null]);
  });
});

describe("Longues périodes", () => {
  const JOUR = 86_400_000;
  /** Ajoute un relevé passé, dont les réponses copient celles du dernier. */
  const vieillir = async ({ banc, id }: Essai, jours: number, n: number): Promise<string> => {
    const releve = `vieux-${jours}`;
    await banc.db.prepare("INSERT INTO releves (id, client_id, cree_le, termine_le, statut, origine, prevues, recues) VALUES (?1, ?2, ?3, ?3, 'termine', 'planifie', ?4, ?4)")
      .bind(releve, id, Date.now() - jours * JOUR, n).run();
    const { results } = await banc.db.prepare("SELECT * FROM reponses WHERE client_id = ?1 LIMIT 1").bind(id).all<Record<string, unknown>>();
    const colonnes = Object.keys(results[0]!).filter((c) => c !== "id");
    await banc.db.prepare(
      `WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ?1)
       INSERT INTO reponses (id, ${colonnes.join(", ")}) SELECT ?2 || '-' || k.i, ${colonnes.map((c) => (c === "cree_le" ? "?3 + k.i" : c === "releve_id" ? "?2" : c)).join(", ")}
       FROM k, (SELECT * FROM reponses WHERE client_id = ?4 ORDER BY cree_le DESC LIMIT 1)`,
    ).bind(n, releve, Date.now() - jours * JOUR, id).run();
    await banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1").run();
    return releve;
  };

  it("s'arrête entre deux relevés quand la période compte trop de réponses, et le dit sur chaque onglet", async (t) => {
    const e = await mesurer(t);
    await vieillir(e, 10, 40);
    assert.equal((await lire<Pointage>(e, "pointage?periode=30")).depuis, null);
    assert.equal((await lire<Pointage>(e, "pointage?periode=30")).total.n, 58);
    await vieillir(e, 20, 2_500);
    assert.equal((await lire<VueSources>(e, "sources?periode=30")).depuis, null);
    await vieillir(e, 25, REPONSES_LUES);
    for (const vue of ["pointage", "sources", "recherches", "verbatims"]) {
      const { depuis } = await lire<{ depuis: number | null }>(e, `${vue}?periode=30`);
      assert.ok(depuis !== null && Math.abs(depuis - (Date.now() - 20 * JOUR)) < 60_000, vue);
    }
    assert.equal((await lire<Pointage>(e, "pointage?periode=30")).total.n, 58 + 2_500);
    assert.equal((await lire<Pointage>(e, "pointage")).depuis, null, "un seul relevé se lit toujours en entier");
  });

  it("garde entier un relevé qui dépasse la limite à lui seul", async (t) => {
    const e = await preparer(t);
    await e.banc.db.prepare("INSERT INTO releves (id, client_id, cree_le, statut, origine, prevues, recues) VALUES ('seul', ?1, ?2, 'termine', 'manuel', 30000, 30000)").bind(e.id, Date.now() - JOUR).run();
    const { depuis } = await cadrer(e.banc.db, { id: e.id, nom: "" }, { periode: "30", comparer: null }, await listerReleves(e.banc.db, e.id), Date.now());
    assert.equal(depuis, null);
  });

  it("ne compare pas des sources effacées, et ne prend pas un site d'avant pour un nouveau", async (t) => {
    const e = await mesurer(t);
    const vieux = await vieillir(e, 40, 30);
    const annuaire = async (): Promise<[number | null, number, number]> => {
      const v = await lire<VueSources>(e, "sources?periode=30");
      return [v.sources.find((s) => s.domaine === "annuaire-artisans.example")!.avant, v.citables, v.effacees];
    };
    assert.notEqual((await annuaire())[0], 0);
    await e.banc.db.prepare("UPDATE reponses SET texte = NULL, extrait = NULL, sources = '[]', requetes = '[]' WHERE releve_id = ?1").bind(vieux).run();
    await e.banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1").run();
    assert.deepEqual(await annuaire(), [null, 12, 0]);
    const long = await lire<VueSources>(e, "sources?periode=90");
    assert.equal(long.citables, 12, "la part d'un site se calcule sur les réponses qui ont encore leurs sources");
  });
});

describe("Phrases de la synthèse", () => {
  const bilan = (n: number, nomme: number, plus: object = {}) => ({ n, nomme, cite: 0, citables: 0, rang: null, premier: 0, voix: [0, 0], ...plus });
  const vue = (plus: object): Pointage => ({ client: { id: "a", nom: "Tessandrel" }, total: bilan(6, 2), comparaison: null, parMoteur: {}, marques: [], ...plus }) as unknown as Pointage;
  const marque = (nom: string, n: number, estClient = false) => ({ id: nom, nom, n, estClient });

  it("ne prend pas l'absence de preuve pour une égalité", () => {
    const [, phrase] = resumer(vue({ total: bilan(6, 2), parMoteur: { chatgpt: bilan(3, 2), gemini: bilan(3, 0) } }), "dernier");
    assert.equal(phrase, "D'un moteur à l'autre, l'écart est trop petit pour conclure.");
    const deux = resumer(vue({ parMoteur: { chatgpt: bilan(3, 2), gemini: bilan(3, 0) }, comparaison: { nomme: { avant: [1, 6], apres: [2, 6] }, cite: null, partielle: false } }), "dernier");
    assert.deepEqual(deux.slice(1), ["D'un moteur à l'autre comme par rapport au relevé précédent, l'écart est trop petit pour conclure."]);
    const nette = resumer(vue({ total: bilan(60, 30), parMoteur: { chatgpt: bilan(30, 28), gemini: bilan(30, 2) } }), "dernier")[1];
    assert.equal(nette, "ChatGPT le fait dans 93\u00A0% des cas, Gemini dans 7\u00A0%.");
  });

  it("donne le bon sens à un écart de moins d'un point, et se tait sur un écart nul", () => {
    const phrase = (avant: [number, number], apres: [number, number]): string => resumer(vue({ comparaison: { nomme: { avant, apres }, cite: null, partielle: false } }), "30")[1]!;
    assert.equal(phrase([45_000, 90_000], [45_430, 90_000]), "La présence de Tessandrel gagne moins d'un\u00A0point par rapport aux 30 jours d'avant, un écart trop grand pour tenir au hasard.");
    assert.equal(phrase([20, 40], [32, 40]), "La présence de Tessandrel gagne 30\u00A0points par rapport aux 30 jours d'avant, un écart trop grand pour tenir au hasard.");
    assert.equal(phrase([3, 9], [4, 9]), "L'écart par rapport aux 30 jours d'avant est trop petit pour conclure.");
    assert.equal(phrase([3, 9], [3, 9]), "La présence de Tessandrel ne bouge pas par rapport aux 30 jours d'avant.");
  });

  it("ne classe pas une marque devant le client pour une réponse de plus", () => {
    const lire = (n: number, autre: number): string => resumer(vue({ total: bilan(36, n), marques: [marque("Corvéon", autre), marque("Tessandrel", n, true)] }), "dernier").at(-1)!;
    assert.equal(lire(9, 10), "Corvéon (10) est nommée un peu plus souvent que Tessandrel (9), sans qu'on puisse conclure.");
    assert.equal(lire(9, 30), "Corvéon passe devant, avec 30\u00A0réponses.");
    assert.equal(lire(9, 9), "Aucune marque suivie n'est nommée plus souvent.");
  });

  it("accorde le singulier, et n'écrit ni 0 % pour une présence rare ni une absence de site pour une absence de citation", () => {
    assert.deepEqual(resumer(vue({ total: bilan(1, 0) }), "dernier"), ["La seule réponse reçue ne nomme pas Tessandrel."]);
    assert.equal(resumer(vue({ total: bilan(300, 1) }), "dernier")[0], "Sur 300\u00A0réponses, une seule nomme Tessandrel, soit moins de\u00A01\u00A0%.");
    assert.equal(resumer(vue({ total: bilan(9, 9, { citables: 6 }) }), "dernier", false).at(-1), "Aucun site n'est enregistré dans la fiche : ses citations ne peuvent pas se compter.");
  });
});
