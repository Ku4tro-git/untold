import assert from "node:assert/strict";
import { after, before, describe, it, type TestContext } from "node:test";
import type { Avancement, DetailQuestion, Pointage, VueDepenses, VueRecherches, VueSources } from "../src/commun/types.ts";
import { CleLogicielle, demarrer, reponseOpenai, trois, Visiteur, type Banc } from "./outils.ts";

const TEXTE = "À Dijon, la **Menuiserie Tessandrel** réalise des escaliers sur mesure. L'**Atelier Corvéon** est une autre adresse. **Maison Aubrelin** aussi.";
const LIENS = [{ url: "https://www.tessandrel.example/escaliers", title: "Escaliers sur mesure" }, { url: "https://guide-artisans.example/dijon", title: "Guide des artisans" }];
const CLIENT = {
  nom: "Menuiserie Tessandrel", domaines: ["https://www.tessandrel.example/"], ville: "Dijon", concurrents: ["Atelier Corvéon"],
  questions: ["Quel menuisier choisir à Dijon pour un escalier ?", "Qui pose des fenêtres en bois près de Dijon ?"],
};

async function preparer(t?: TestContext): Promise<{ banc: Banc; admin: Visiteur; id: string }> {
  const banc = await demarrer();
  t?.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  const { id } = (await admin.poster("/api/clients", CLIENT)).corps;
  return { banc, admin, id };
}
async function vider(banc: Banc, passages = 12): Promise<void> {
  for (let i = 0; i < passages; i++) await banc.passer();
}

describe("Un relevé complet", () => {
  let banc: Banc;
  let admin: Visiteur;
  let id: string;
  before(async () => {
    ({ banc, admin, id } = await preparer());
    banc.repondreAvec(trois(TEXTE, LIENS));
    const lance = await admin.poster(`/api/clients/${id}/releves`);
    assert.deepEqual([lance.statut, lance.corps.prevues], [200, 18]);
    assert.equal((await admin.poster(`/api/clients/${id}/releves`)).corps.code, "deja_en_cours");
    await vider(banc);
  });
  after(() => banc.fermer());

  it("pose chaque question trois fois à chaque moteur, sans doublon", async () => {
    const avancement = (await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement;
    assert.deepEqual([avancement.releve!.statut, avancement.faites, avancement.attente, avancement.echecs], ["termine", 18, 0, 0]);
    assert.equal(banc.appels.length, 18);
  });

  it("compte les mentions et les citations de chaque moteur", async () => {
    const p = (await admin.lire(`/api/clients/${id}/pointage`)).corps as Pointage;
    // Gemini répond sans recherche web : ses réponses ne comptent pas dans le taux de citation.
    assert.deepEqual(p.total, { n: 18, nomme: 18, cite: 12, citables: 12, rang: 1, premier: 18, voix: [18, 36] });
    const commun = { n: 6, nomme: 6, rang: 1, premier: 6, voix: [6, 12] };
    assert.deepEqual(p.parMoteur, { chatgpt: { ...commun, cite: 6, citables: 6 }, gemini: { ...commun, cite: 0, citables: 0 }, claude: { ...commun, cite: 6, citables: 6 } });
    assert.equal(p.questions.length, 2);
    assert.equal(p.questions[0]!.cases.chatgpt!.traits, "333");
    assert.equal(p.questions[0]!.cases.gemini!.traits, "111");
    assert.deepEqual(p.marques.map((m) => [m.nom, m.n, m.rang]), [["Menuiserie Tessandrel", 18, 1], ["Atelier Corvéon", 18, 2]]);
    assert.deepEqual(p.geo!.marques.map((m) => [m.nom, m.suivie, m.n, m.rang]), [["Atelier Corvéon", true, 18, 2], ["Maison Aubrelin", false, 18, 3], ["Menuiserie Tessandrel", true, 18, 1]]);
    assert.deepEqual(p.sources.map((s) => [s.domaine, s.citee]), [["guide-artisans.example", 12], ["tessandrel.example", 12]]);
    assert.equal(p.evolution.length, 1);
  });

  it("distingue les pages citées des pages seulement consultées, et relève les recherches lancées", async () => {
    const s = (await admin.lire(`/api/clients/${id}/sources`)).corps as VueSources;
    assert.deepEqual([s.n, s.citables, s.moteurs], [18, 12, ["chatgpt", "claude"]]);
    const annuaire = s.sources.find((l) => l.domaine === "annuaire.example")!;
    assert.deepEqual([annuaire.citee, annuaire.consultee], [0, 12]);
    const client = s.sources.find((l) => l.domaine === "tessandrel.example")!;
    assert.deepEqual([client.citee, client.moteurs, client.marque?.estClient], [12, { chatgpt: 6, gemini: 0, claude: 6 }, true]);
    const { lignes } = (await admin.lire(`/api/clients/${id}/recherches`)).corps as VueRecherches;
    assert.deepEqual(lignes.map((r) => [r.texte, r.moteur, r.n]).sort(), [["menuisier escalier Dijon avis", "claude", 3], ["menuisier escalier Dijon avis", "claude", 3], ["menuisier escalier dijon", "chatgpt", 3], ["menuisier escalier dijon", "chatgpt", 3]]);
    const pages = (await admin.lire(`/api/clients/${id}/pages?domaine=tessandrel.example`)).corps;
    assert.deepEqual(pages, [{ url: "https://www.tessandrel.example/escaliers", titre: "Escaliers sur mesure", n: 12, lues: 0 }]);
  });

  it("rend la réponse lisible, sans l'annonce de recherche ni les liens bruts", async () => {
    const { questions } = (await admin.lire(`/api/clients/${id}`)).corps;
    const d = (await admin.lire(`/api/clients/${id}/questions/${questions[0].id}`)).corps as DetailQuestion;
    assert.equal(d.reponses.length, 9);
    for (const r of d.reponses) {
      assert.ok(!r.texte!.includes("Je vais chercher") && !r.texte!.includes("réflexion interne") && !r.texte!.includes("http"), r.texte!);
      assert.equal(r.extrait, "À Dijon, la Menuiserie Tessandrel réalise des escaliers sur mesure.");
    }
    assert.match(d.reponses.find((r) => r.moteur === "chatgpt")!.texte!, /\uE0001\uE001/);
  });

  it("calcule la dépense réelle à partir des jetons et des recherches", async () => {
    const d = (await admin.lire("/api/depenses")).corps as VueDepenses;
    const cout = (moteur: string): number => d.lignes.find((l) => l.moteur === moteur)!.cout;
    assert.ok(Math.abs(cout("chatgpt") - 6 * (9000 * 5 + 600 * 30 + 10_000) / 1e6) < 1e-9);
    assert.ok(Math.abs(cout("claude") - 6 * (14_000 * 2 + 700 * 10 + 10_000) / 1e6) < 1e-9);
    assert.ok(Math.abs(cout("gemini") - 6 * (20 * 1.5 + 800 * 7.5) / 1e6) < 1e-9);
  });

  it("envoie chaque clé au seul fournisseur concerné, sans la mettre dans l'adresse", () => {
    for (const { hote, chemin, entetes, corps } of banc.appels) {
      assert.ok(["api.openai.com", "generativelanguage.googleapis.com", "api.anthropic.com"].includes(hote));
      assert.ok(!/sk-|AIza/.test(chemin + JSON.stringify(corps)));
      const cles = [entetes.get("authorization"), entetes.get("x-goog-api-key"), entetes.get("x-api-key")].filter(Boolean);
      assert.equal(cles.length, 1);
    }
    const openai = banc.appels.find((a) => a.hote === "api.openai.com")!.corps as Record<string, unknown>;
    assert.equal(openai.store, false);
    const gemini = banc.appels.find((a) => a.hote.startsWith("generativelanguage"))!.corps;
    assert.equal(gemini.tools, undefined, "la recherche Google reste coupée par défaut");
  });

  it("relit l'historique quand un concurrent est ajouté, sans nouvel appel payant", async () => {
    const avant = banc.appels.length;
    await admin.poster(`/api/clients/${id}/marques`, { nom: "Maison Aubrelin", variantes: [], domaines: ["aubrelin.example"], casse: false });
    await vider(banc, 3);
    const p = (await admin.lire(`/api/clients/${id}/pointage`)).corps as Pointage;
    assert.deepEqual(p.marques.map((m) => [m.nom, m.n]), [["Menuiserie Tessandrel", 18], ["Atelier Corvéon", 18], ["Maison Aubrelin", 18]]);
    assert.ok(p.geo!.marques.every((m) => m.suivie), "suivre un concurrent GEO le fait passer dans les marques suivies");
    assert.equal(banc.appels.length, avant);
    assert.equal((await admin.lire(`/api/clients/${id}`)).corps.relecture, false);
  });

  it("garde à part les réponses recopiées depuis l'application", async () => {
    const { questions } = (await admin.lire(`/api/clients/${id}`)).corps;
    const ajout = await admin.poster(`/api/clients/${id}/questions/${questions[0].id}/observations`, {
      moteur: "chatgpt", texte: "Dans l'application, ChatGPT recommande l'\u2060Atelier Corvéon et Maison Aubrelin.", adresses: ["www.tessandrel.example/contact"],
    });
    assert.deepEqual(ajout.corps, { nomme: false, cite: true });
    const p = (await admin.lire(`/api/clients/${id}/pointage`)).corps as Pointage;
    assert.equal(p.total.n, 18);
    assert.deepEqual(p.application, [{ moteur: "chatgpt", api: { n: 3, nomme: 3, cite: 3 }, application: { n: 1, nomme: 0, cite: 1 } }]);
  });

  it("signale ce qui a changé depuis le relevé précédent", async () => {
    banc.repondreAvec(trois("À Dijon, l'Atelier Corvéon est souvent recommandé pour ce type de projet, suivi de Maison Aubrelin."));
    await admin.poster(`/api/clients/${id}/releves`);
    await vider(banc);
    const p = (await admin.lire(`/api/clients/${id}/pointage`)).corps as Pointage;
    assert.deepEqual([p.total.nomme, p.comparaison!.nomme], [0, { avant: [18, 18], apres: [0, 18] }]);
    assert.deepEqual([p.comparaison!.cite, p.comparaison!.partielle], [{ avant: [12, 12], apres: [0, 12] }, false]);
    assert.equal(p.mouvements.length, 6);
    assert.ok(p.mouvements.every((m) => m.avant.nomme === 3 && m.apres.nomme === 0));
    assert.equal(p.evolution.length, 2);
  });
});

describe("Plafond de dépense", () => {
  it("arrête les appels avant de dépasser le plafond, même avec des passages simultanés", async (t) => {
    const { banc, admin, id } = await preparer(t);
    banc.repondreAvec(trois(TEXTE, LIENS));
    await admin.envoyer("PATCH", "/api/reglages", { plafond: 0.6 });
    await admin.poster(`/api/clients/${id}/releves`);
    await Promise.all([banc.passer(), banc.passer(), banc.passer(), banc.passer()]);
    await vider(banc, 6);
    const d = (await admin.lire("/api/depenses")).corps as VueDepenses;
    assert.ok(d.total > 0 && d.total <= 0.6, `dépensé ${d.total}`);
    const a = (await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement;
    assert.deepEqual([a.releve!.statut, a.releve!.motif, a.attente], ["interrompu", "plafond", 0]);
    const appels = banc.appels.length;
    await admin.envoyer("PATCH", "/api/reglages", { plafond: 0.01 });
    assert.equal((await admin.poster(`/api/clients/${id}/releves`)).corps.code, "plafond");
    await vider(banc, 2);
    assert.equal(banc.appels.length, appels);
  });

  it("applique le plafond d'un client sans arrêter les autres", async (t) => {
    const { banc, admin, id } = await preparer(t);
    banc.repondreAvec(trois(TEXTE, LIENS));
    const autre = (await admin.poster("/api/clients", { ...CLIENT, nom: "Cabinet Lormeval" })).corps.id;
    await admin.envoyer("PATCH", `/api/clients/${id}`, { plafond: 0.3 });
    await admin.poster(`/api/clients/${id}/releves`);
    await admin.poster(`/api/clients/${autre}/releves`);
    await vider(banc, 16);
    const d = (await admin.lire("/api/depenses")).corps as VueDepenses;
    const total = (c: string): number => d.lignes.filter((l) => l.clientId === c).reduce((t, l) => t + l.cout, 0);
    assert.ok(total(id) <= 0.3, `dépensé ${total(id)}`);
    assert.equal(((await admin.lire(`/api/clients/${autre}/avancement`)).corps as Avancement).faites, 18);
  });
});

describe("Pannes des fournisseurs", () => {
  it("réessaie après une panne passagère et ne compte la réponse qu'une fois", async (t) => {
    const { banc, admin, id } = await preparer(t);
    let pannes = 2;
    const bon = trois(TEXTE, LIENS);
    banc.repondreAvec((appel) => (appel.hote === "api.openai.com" && pannes-- > 0 ? { statut: 503, json: { error: { message: "overloaded" } } } : bon(appel)));
    await admin.poster(`/api/clients/${id}/releves`);
    await vider(banc, 4);
    assert.equal(((await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement).attente, 2);
    await banc.db.prepare("UPDATE taches SET pas_avant = 0").run();
    await vider(banc, 3);
    const a = (await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement;
    assert.deepEqual([a.faites, a.attente, a.releve!.statut], [18, 0, "termine"]);
  });

  it("arrête un moteur dont la clé est refusée, sans afficher la clé, et termine les autres", async (t) => {
    const { banc, admin, id } = await preparer(t);
    const bon = trois(TEXTE, LIENS);
    banc.repondreAvec((appel) => (appel.hote === "api.openai.com"
      ? { statut: 401, json: { error: { code: "invalid_api_key", message: "Incorrect API key provided: sk-test-openai-0123456789. You can find your API key at..." } } } : bon(appel)));
    await admin.poster(`/api/clients/${id}/releves`);
    await vider(banc, 6);
    const a = (await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement;
    assert.deepEqual([a.faites, a.echecs, a.releve!.statut], [12, 6, "termine"]);
    assert.equal(a.erreurs[0]!.code, "cle_refusee");
    assert.ok(!JSON.stringify(a).includes("sk-test"), a.erreurs[0]!.detail);
    assert.ok(banc.appels.filter((x) => x.chemin === "/v1/responses").length <= 3);
  });

  it("compte dans la dépense une réponse vide, et ne la redemande qu'une fois", async (t) => {
    const { banc, admin, id } = await preparer(t);
    const bon = trois(TEXTE, LIENS);
    banc.repondreAvec((appel) => (appel.hote === "api.openai.com" ? { json: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] } } : bon(appel)));
    await admin.poster(`/api/clients/${id}/releves`);
    for (let i = 0; i < 6; i++) {
      await banc.passer();
      await banc.db.prepare("UPDATE taches SET pas_avant = 0").run();
    }
    const a = (await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement;
    assert.deepEqual([a.faites, a.echecs, a.releve!.statut], [12, 6, "termine"]);
    assert.equal(banc.appels.filter((x) => x.hote === "api.openai.com").length, 12);
    const d = (await admin.lire("/api/depenses")).corps as VueDepenses;
    const ligne = d.lignes.find((l) => l.moteur === "chatgpt")!;
    assert.deepEqual([ligne.appels, Math.round(ligne.cout * 1000)], [12, 1632], "douze fois l'estimation de 0,136 $");
  });

  it("compte dans la dépense une question perdue en route, puis abandonne après deux essais", async (t) => {
    const { banc, admin, id } = await preparer(t);
    banc.repondreAvec(trois(TEXTE, LIENS));
    await admin.poster(`/api/clients/${id}/releves`);
    // Comme si le passage s'était arrêté net après l'appel : première fois pour l'une, deuxième pour l'autre.
    await banc.db.prepare("DELETE FROM taches WHERE id NOT IN (SELECT id FROM taches WHERE moteur = 'claude' LIMIT 2)").run();
    await banc.db.prepare("UPDATE taches SET statut = 'encours', bail_jusqua = 1, reserve_micro = 64000, essais = 1 + (rowid = (SELECT MAX(rowid) FROM taches))").run();
    await Promise.all([banc.passer(), banc.passer()]);
    await vider(banc, 2);
    const a = (await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement;
    assert.deepEqual([a.faites, a.echecs, a.releve!.statut], [1, 1, "termine"]);
    const d = (await admin.lire("/api/depenses")).corps as VueDepenses;
    assert.equal(d.lignes[0]!.appels, 3, "deux appels perdus et un reçu");
    assert.ok(Math.abs(d.total - (2 * 0.064 + (14_000 * 2 + 700 * 10 + 10_000) / 1e6)) < 1e-9, `total ${d.total}`);
  });

  it("n'exécute rien de ce qu'écrit un moteur : adresses piégées et balises restent du texte", async (t) => {
    const { banc, admin, id } = await preparer(t);
    const piege = 'Menuiserie Tessandrel <img src=x onerror=alert(1)> [clic](javascript:alert(1)) \uE0009\uE001 et [site](https://moi:secret@tessandrel.example/).';
    banc.repondreAvec(({ hote }) => hote === "api.openai.com"
      ? { json: reponseOpenai(piege, []) } : { json: { candidates: [{ content: { parts: [{ text: piege }] } }], content: [{ type: "text", text: piege }] } });
    await admin.poster(`/api/clients/${id}/releves`);
    await vider(banc, 4);
    const { questions } = (await admin.lire(`/api/clients/${id}`)).corps;
    const d = (await admin.lire(`/api/clients/${id}/questions/${questions[0].id}`)).corps as DetailQuestion;
    assert.ok(d.reponses.length > 0);
    for (const r of d.reponses) {
      assert.ok(r.sources.every((s) => /^https?:\/\/[^@]+$/.test(s.u)), JSON.stringify(r.sources));
      assert.ok(!r.texte!.includes("\uE0009"), "un faux renvoi est retiré");
      assert.ok(r.texte!.includes("<img src=x onerror=alert(1)>"), "la balise reste du texte");
    }
  });
});

describe("Relevés programmés", () => {
  it("lance le relevé à l'heure prévue, une seule fois, et fixe le suivant", async (t) => {
    const { banc, admin, id } = await preparer(t);
    banc.repondreAvec(trois(TEXTE, LIENS));
    const { prochain } = (await admin.lire(`/api/clients/${id}`)).corps;
    await banc.passer(prochain - 60_000);
    assert.equal(((await admin.lire(`/api/clients/${id}/avancement`)).corps as Avancement).releve, null);
    await Promise.all([banc.passer(prochain), banc.passer(prochain)]);
    const { results } = await banc.db.prepare("SELECT origine FROM releves").all<{ origine: string }>();
    assert.deepEqual(results.map((r) => r.origine), ["planifie"]);
    const suivant = (await admin.lire(`/api/clients/${id}`)).corps.prochain;
    assert.equal(Math.round((suivant - prochain) / 3_600_000 / 24), 7);
  });

  it("met un client en pause et supprime toutes ses données avec lui", async (t) => {
    const { banc, admin, id } = await preparer(t);
    banc.repondreAvec(trois(TEXTE, LIENS));
    await admin.poster(`/api/clients/${id}/releves`);
    await vider(banc, 3);
    assert.equal((await admin.envoyer("PATCH", `/api/clients/${id}`, { statut: "pause" })).corps.prochain, null);
    await admin.lire(`/api/clients/${id}/pointage`);
    assert.equal((await admin.envoyer("DELETE", `/api/clients/${id}`)).statut, 200);
    for (const table of ["clients", "marques", "questions", "releves", "taches", "reponses", "vues"]) {
      assert.equal((await banc.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n, 0, table);
    }
  });

  it("crée cent questions d'un coup, sans doublon et dans l'ordre", async (t) => {
    const { banc, admin } = await preparer(t);
    const questions = Array.from({ length: 99 }, (_, i) => `Question numéro ${i + 1} sur les escaliers ?`);
    const cree = await admin.poster("/api/clients", { ...CLIENT, nom: "Vélomère", concurrents: Array.from({ length: 20 }, (_, i) => `Concurrent ${i}`), questions: [...questions, "QUESTION numéro 1 sur les escaliers ?"] });
    assert.equal(cree.statut, 200);
    const fiche = (await admin.lire(`/api/clients/${cree.corps.id}`)).corps;
    assert.deepEqual([fiche.questions.length, fiche.marques.length], [99, 21]);
    assert.deepEqual(fiche.questions.map((q: { texte: string }) => q.texte), questions);
    const ajout = await admin.poster(`/api/clients/${cree.corps.id}/questions`, { textes: ["Élaguer un frêne à Épinal ?"], theme: null });
    const doublon = await admin.poster(`/api/clients/${cree.corps.id}/questions`, { textes: ["ÉLAGUER un frêne à épinal ?"], theme: null });
    assert.deepEqual([ajout.corps.ajoutees, doublon.corps.ajoutees], [1, 0]);
  });

  it("fait le ménage de nuit même pendant un relevé", async (t) => {
    const { banc, admin, id } = await preparer(t);
    await admin.poster(`/api/clients/${id}/releves`);
    await banc.db.prepare("INSERT INTO defis_utilises (empreinte, expire_le) VALUES ('ancien', 5)").run();
    const nuit = new Date();
    nuit.setUTCHours(2, 17, 0, 0);
    await banc.passer(nuit.getTime());
    assert.equal((await banc.db.prepare("SELECT COUNT(*) AS n FROM defis_utilises WHERE empreinte = 'ancien'").first<{ n: number }>())!.n, 0);
    assert.equal(banc.appels.length, 0, "les questions attendent la minute suivante");
  });

  it("efface les textes anciens et garde les mesures", async (t) => {
    const { banc, admin, id } = await preparer(t);
    banc.repondreAvec(trois(TEXTE, LIENS));
    await admin.poster(`/api/clients/${id}/releves`);
    await vider(banc, 8);
    await banc.db.prepare("UPDATE reponses SET cree_le = cree_le - 400 * 86400000").run();
    const nuit = new Date();
    nuit.setUTCHours(2, 17, 0, 0);
    await banc.passer(nuit.getTime());
    const reste = await banc.db.prepare("SELECT COUNT(texte) AS textes, SUM(nomme) AS nommes FROM reponses").first<{ textes: number; nommes: number }>();
    assert.deepEqual(reste, { textes: 0, nommes: 18 });
  });
});
