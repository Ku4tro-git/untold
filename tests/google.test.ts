// Google relié en lecture seule : l'accord, le jeton, les propriétés, les chiffres et leur rapprochement avec les réponses.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it, type TestContext } from "node:test";
import { assistantDe, clePage, croiser, dansFiltre, fenetre, parSemaine } from "../src/commun/performance.ts";
import type { LectureGa4, LectureGsc, ProprietesGoogle, VuePerformance } from "../src/commun/types.ts";
import { demarrer, PAGE, trois, Visiteur, type Appel, type Banc, type FauxMoteur } from "./outils.ts";

const JOUR = 86_400_000;
const PORTEES = ["https://www.googleapis.com/auth/webmasters.readonly", "https://www.googleapis.com/auth/analytics.readonly"];
const DURABLE = "1//jeton-durable-secret";
const [GSC, GA4] = ["sc-domain:tessandrel.example", "properties/310000001"];
type Rendu = Awaited<ReturnType<FauxMoteur>>;

/** Un Google minimal. `change` remplace la réponse d'un appel, pour les pannes. */
const google = (change: (appel: Appel) => Rendu | null = () => null): FauxMoteur => (appel) => {
  const autre = change(appel);
  if (autre) return autre;
  const { hote, chemin, corps } = appel;
  const f = fenetre(28, Date.now());
  if (hote === "oauth2.googleapis.com") return { json: chemin === "/revoke" ? {} : { access_token: "acces-1", scope: PORTEES.join(" "), ...(corps.grant_type === "authorization_code" && { refresh_token: DURABLE }) } };
  if (hote === "analyticsadmin.googleapis.com") return { json: { accountSummaries: [{ displayName: "Agence", propertySummaries: [{ property: GA4, displayName: "Tessandrel" }, { property: "pirate/../1", displayName: "?" }] }] } };
  if (chemin === "/webmasters/v3/sites") return { json: { siteEntry: [{ siteUrl: GSC, permissionLevel: "siteOwner" }, { siteUrl: "https://autre.example/", permissionLevel: "siteUnverifiedUser" }] } };
  if (hote === "www.googleapis.com") {
    if (corps.scope !== "generativeAi") return { json: { rows: [{ clicks: 200, impressions: 9000 }] } };
    return { json: { rows: (corps.dimensions as string[])[0] === "date" ? [{ keys: [f.avantAu], impressions: 40, clicks: 1 }, { keys: [f.au], impressions: 60, clicks: 3 }] : [{ keys: ["https://www.tessandrel.example/fenetres/"], impressions: 60, clicks: 3 }] } };
  }
  if (hote === "analyticsdata.googleapis.com") {
    const ligne = (d: string[], m: number[]) => ({ dimensionValues: d.map((value) => ({ value })), metricValues: m.map((v) => ({ value: String(v) })) });
    const nu = (j: string): string => j.replaceAll("-", "");
    return { json: { reports: [
      { rows: [ligne([nu(f.au), "chatgpt.com"], [50, 40, 4, 0]), ligne([nu(f.du), "claude.ai"], [10, 8, 0, 0]), ligne([nu(f.avantAu), "chatgpt.com"], [30, 20, 1, 0]), ligne([nu(f.au), "nouvel-assistant.example"], [2, 1, 0, 0])] },
      { rows: [ligne([], [1062, 600, 24, 0])], metadata: { currencyCode: "EUR" } },
      { rows: [ligne(["tessandrel.example", "/escaliers"], [45, 30, 4, 0]), ligne(["(not set)", "(not set)"], [3, 0, 0, 0])] },
      { rows: [ligne(["demande_devis"], [4])] },
    ] } };
  }
  return trois("La **Menuiserie Tessandrel** convient.", [{ url: "https://www.tessandrel.example/escaliers", title: "Escaliers" }, { url: "https://tessandrel.example/parquets", title: "Parquets" }])(appel);
};

async function preparer(t: TestContext, variables: Record<string, string> = {}): Promise<{ banc: Banc; admin: Visiteur; id: string }> {
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10", ...variables } });
  t.after(() => banc.fermer());
  banc.repondreAvec(google());
  const admin = new Visiteur(banc);
  await admin.installer();
  const { id } = (await admin.poster("/api/clients", { nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: [], questions: ["Quel menuisier choisir à Dijon pour un escalier ?"] })).corps;
  return { banc, admin, id };
}
async function demander(admin: Visiteur): Promise<URL> {
  const { statut, corps } = await admin.poster("/api/google/accord");
  assert.equal(statut, 200, JSON.stringify(corps));
  return new URL(corps.adresse);
}
async function relier(admin: Visiteur): Promise<void> {
  const etat = (await demander(admin)).searchParams.get("state");
  assert.equal((await admin.poster("/api/google/retour", { code: "code-unique", etat })).statut, 200);
}
const lire = async (v: Visiteur, id: string, jours = 28): Promise<VuePerformance> => {
  const { statut, corps } = await v.lire(`/api/clients/${id}/performance?jours=${jours}`);
  assert.equal(statut, 200, JSON.stringify(corps));
  return corps as VuePerformance;
};
const chezGoogle = (banc: Banc): Appel[] => banc.appels.filter((a) => a.hote.endsWith("googleapis.com") && !a.hote.startsWith("generativelanguage"));

describe("Calcul de l'onglet Performance", () => {
  it("reconnaît les assistants sans attraper les sosies", () => {
    const cas = { "chatgpt.com": "chatgpt", openai: "chatgpt", "gemini.google.com": "gemini", "claude.ai": "claude", "www.perplexity.ai": "perplexity", "copilot.microsoft.com": "copilot", "chat.mistral.ai": "mistral", "x.ai": "grok", "claudette.example": "autres", "max.ai": "autres", google: "autres" };
    for (const [source, attendu] of Object.entries(cas)) assert.equal(assistantDe(source), attendu, source);
  });

  it("compare des semaines entières, trois jours en arrière", () => {
    assert.deepEqual(fenetre(28, Date.parse("2026-12-29T15:00:00Z")), { du: "2026-11-29", au: "2026-12-26", avantDu: "2026-11-01", avantAu: "2026-11-28" });
    const jours = Array.from({ length: 84 }, (_, i) => ({ jour: `j${i}`, n: 1 }));
    assert.deepEqual([parSemaine(jours).length, parSemaine(jours)[11]], [12, { jour: "j77", fin: "j83", n: 7 }]);
  });

  it("réunit les écritures d'une même page et range les écarts", () => {
    assert.equal(clePage("https://www.exemple.fr/%C3%A9t%C3%A9/?a=1#b"), "exemple.fr/été");
    assert.equal(clePage("https://exemple.fr"), "exemple.fr/");
    assert.equal(clePage("javascript:alert(1)"), null);
    const gsc = { pages: [["https://www.exemple.fr/a/", 9, 1], ["https://exemple.fr/c", 5, 0]] } as unknown as LectureGsc;
    const ga4 = { pages: [["www.exemple.fr", "/a", 7, 2]] } as unknown as LectureGa4;
    const pages = croiser([{ url: "https://exemple.fr/a", moteur: "chatgpt", n: 3 }, { url: "https://exemple.fr/b", moteur: "claude", n: 2 }], gsc, ga4);
    assert.deepEqual(pages.map((p) => [p.cle, p.citations, p.affichages, p.visites, p.conversions]), [["exemple.fr/a", 3, 9, 7, 2], ["exemple.fr/b", 2, 0, 0, 0], ["exemple.fr/c", 0, 5, 0, 0]]);
    const garder = (f: "sans_visite" | "hors_questions", v: { ga4: LectureGa4 | null }) => pages.filter((p) => dansFiltre(p, f, v)).map((p) => p.cle);
    assert.deepEqual([garder("sans_visite", { ga4 }), garder("hors_questions", { ga4 }), garder("sans_visite", { ga4: null })], [["exemple.fr/b"], ["exemple.fr/c"], []]);
  });
});

describe("Accord de Google", () => {
  it("demande deux accès en lecture seule, avec PKCE, et revient à l'adresse exacte", async (t) => {
    const { banc, admin } = await preparer(t);
    const adresse = await demander(admin);
    const p = adresse.searchParams;
    assert.equal(adresse.origin, "https://accounts.google.com");
    assert.deepEqual(p.get("scope")!.split(" "), PORTEES);
    assert.deepEqual([p.get("redirect_uri"), p.get("access_type"), p.get("code_challenge_method")], [PAGE, "offline", "S256"]);
    assert.ok(!adresse.href.includes("secret-google"));
    await admin.poster("/api/google/retour", { code: "code-unique", etat: p.get("state") });
    const echange = chezGoogle(banc).at(-1)!;
    assert.deepEqual([echange.chemin, echange.corps.code, echange.corps.redirect_uri], ["/token", "code-unique", PAGE]);
    assert.equal(createHash("sha256").update(String(echange.corps.code_verifier)).digest("base64url"), p.get("code_challenge"));
  });

  it("chiffre le jeton durable et ne le rend à personne", async (t) => {
    const { banc, admin, id } = await preparer(t);
    await relier(admin);
    const { jeton } = (await banc.db.prepare("SELECT jeton FROM google_connexion").first<{ jeton: string }>())!;
    assert.ok(!jeton.includes("durable") && !Buffer.from(jeton.split(".")[1]!, "base64url").toString("latin1").includes("durable"));
    await admin.poster(`/api/clients/${id}/google`, { gsc: GSC, ga4: GA4 });
    const vues = await Promise.all(["/api/google", "/api/google/proprietes", "/api/journal?avant=0", `/api/clients/${id}/performance`, "/api/clients"].map((c) => admin.lire(c)));
    assert.ok(vues.every((v) => v.statut === 200));
    assert.ok(!/durable|acces-1|secret-google/.test(JSON.stringify(vues.map((v) => v.corps))) && !JSON.stringify(vues.map((v) => v.corps)).includes(jeton));
    // Le jeton déchiffré repart bien chez Google.
    assert.ok(chezGoogle(banc).some((a) => a.corps.refresh_token === DURABLE));
  });

  it("refuse un accord demandé par une autre session, trop ancien ou retouché", async (t) => {
    const { banc, admin } = await preparer(t);
    const etat = (await demander(admin)).searchParams.get("state")!;
    const autre = new Visiteur(banc);
    await autre.rejoindre(await admin.inviter("Paul", "admin"));
    const [, alea, signature] = etat.split(".");
    const avant = chezGoogle(banc).length;
    assert.equal((await autre.poster("/api/google/retour", { code: "code-unique", etat })).statut, 409);
    assert.equal((await admin.poster("/api/google/retour", { code: "code-unique", etat: `${Date.now() + JOUR}.${alea}.${signature}` })).statut, 409);
    assert.equal((await admin.poster("/api/google/retour", { code: "code-unique", etat: `${Date.now() - 1}.${alea}.${signature}` })).statut, 409);
    assert.equal(chezGoogle(banc).length, avant, "aucun code n'est parti chez Google");
  });

  it("n'enregistre rien sans accès accordé, et note un accès décoché", async (t) => {
    const { banc, admin } = await preparer(t);
    const tenter = async (scope: string): Promise<number> => {
      banc.repondreAvec(google((a) => (a.chemin === "/token" ? { json: { access_token: "acces-1", refresh_token: DURABLE, scope } } : null)));
      return (await admin.poster("/api/google/retour", { code: "code-unique", etat: (await demander(admin)).searchParams.get("state") })).statut;
    };
    assert.equal(await tenter("openid"), 409);
    assert.equal((await admin.lire("/api/google")).corps.connexion, null);
    assert.equal(await tenter(PORTEES[0]!), 200);
    const { corps } = await admin.lire("/api/google/proprietes") as { corps: ProprietesGoogle };
    assert.deepEqual([corps.gsc, corps.ga4, corps.soucis], [[GSC], [], { ga4: "portee" }]);
  });

  it("dit ce qui manque quand les secrets ne sont pas chez Cloudflare", async (t) => {
    const { admin, id } = await preparer(t, { GOOGLE_CLIENT_SECRET: "" });
    assert.deepEqual((await admin.lire("/api/google")).corps, { configuree: false, retour: PAGE, connexion: null });
    assert.equal((await admin.poster("/api/google/accord")).statut, 409);
    assert.deepEqual([(await lire(admin, id)).reliee, (await lire(admin, id)).pages], [false, []]);
  });

  it("réserve l'accord aux administrateurs, avec une identité confirmée", async (t) => {
    const { banc, admin } = await preparer(t);
    await relier(admin);
    const membre = new Visiteur(banc);
    await membre.rejoindre(await admin.inviter("Paul", "membre"));
    assert.deepEqual([(await membre.poster("/api/google/accord")).statut, (await membre.envoyer("DELETE", "/api/google")).statut, (await membre.lire("/api/google/proprietes")).statut], [403, 403, 200]);
    await banc.db.prepare("UPDATE sessions SET confirmee_le = 0").run();
    for (const [methode, chemin] of [["POST", "/api/google/accord"], ["DELETE", "/api/google"]] as const) assert.equal((await admin.envoyer(methode, chemin)).corps.code, "confirmation");
  });

  it("délie Google : accès révoqué, chiffres et propriétés effacés", async (t) => {
    const { banc, admin, id } = await preparer(t);
    await relier(admin);
    await admin.poster(`/api/clients/${id}/google`, { gsc: GSC, ga4: GA4 });
    await lire(admin, id);
    assert.deepEqual((await admin.envoyer("DELETE", "/api/google")).corps, { revoque: true });
    const revocation = chezGoogle(banc).at(-1)!;
    assert.deepEqual([revocation.chemin, revocation.corps.token], ["/revoke", DURABLE]);
    for (const table of ["google_connexion", "google_liens", "google_vues"]) assert.equal((await banc.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n, 0, table);
  });
});

describe("Onglet Performance", () => {
  it("réunit Search Console, Analytics et les réponses suivies", async (t) => {
    const { banc, admin, id } = await preparer(t);
    await admin.poster(`/api/clients/${id}/releves`);
    for (let i = 0; i < 4; i++) await banc.passer();
    await relier(admin);
    assert.equal((await admin.poster(`/api/clients/${id}/google`, { gsc: GSC, ga4: GA4 })).statut, 200);
    const v = await lire(admin, id);
    assert.deepEqual(v.soucis, {});
    assert.deepEqual([v.ga4!.assistants.map((a) => [a.id, a.visites, a.conversions, a.avant]), v.ga4!.avant.visites, v.ga4!.site.visites, v.ga4!.evenements], [[["chatgpt", 50, 4, 30], ["claude", 10, 0, 0], ["autres", 2, 0, 0]], 30, 1062, [["demande_devis", 4]]]);
    assert.deepEqual([v.ga4!.jours.length, v.ga4!.jours[0]![1], v.ga4!.jours.at(-1)![1]], [28, 10, 52]);
    assert.deepEqual([v.gsc!.avant, v.gsc!.recherche, v.gsc!.jours.at(-1)!.slice(1)], [{ affichages: 40, clics: 1 }, 200, [60, 3]]);
    // ChatGPT et Claude citent deux pages, trois réponses chacun. Une reçoit des visites, l'autre non, une troisième n'est vue que par l'IA de Google.
    assert.deepEqual(v.pages.map((p) => [p.cle, p.moteurs.chatgpt, p.moteurs.claude, p.visites, p.affichages]), [["tessandrel.example/escaliers", 3, 3, 45, 0], ["tessandrel.example/parquets", 3, 3, 0, 0], ["tessandrel.example/fenetres", 0, 0, 0, 60]]);
    // Ce qui part chez Google : la portée IA de Search Console, et la propriété choisie.
    const appels = chezGoogle(banc);
    assert.equal(appels.filter((a) => a.corps.scope === "generativeAi").length, 2);
    assert.ok(appels.some((a) => a.chemin === `/v1beta/${GA4}:batchRunReports` && a.entetes.get("authorization") === "Bearer acces-1"));
  });

  it("garde une lecture douze heures, puis montre la dernière quand Google est en panne", async (t) => {
    const { banc, admin, id } = await preparer(t);
    await relier(admin);
    await admin.poster(`/api/clients/${id}/google`, { gsc: GSC, ga4: GA4 });
    await lire(admin, id);
    const n = chezGoogle(banc).length;
    await lire(admin, id);
    assert.equal(chezGoogle(banc).length, n, "la seconde ouverture n'appelle pas Google");
    await banc.db.prepare("UPDATE google_vues SET lu_le = lu_le - ?1").bind(JOUR).run();
    banc.repondreAvec(google((a) => (a.hote === "analyticsdata.googleapis.com" ? { statut: 403, json: { error: { code: 403, message: "Google Analytics Data API has not been used in project 1 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } } } : null)));
    const v = await lire(admin, id);
    assert.deepEqual([v.soucis, v.ga4!.site.visites, v.gsc!.recherche], [{ ga4: "api" }, 1062, 200]);
    assert.ok(Date.now() - v.lu! > JOUR / 2, "l'heure affichée est celle de la plus ancienne lecture");
  });

  it("signale un accord retiré chez Google, et repart quand le compte est relié", async (t) => {
    const { banc, admin, id } = await preparer(t);
    await relier(admin);
    await admin.poster(`/api/clients/${id}/google`, { gsc: GSC, ga4: null });
    banc.repondreAvec(google((a) => (a.chemin === "/token" && a.corps.grant_type === "refresh_token" ? { statut: 400, json: { error: "invalid_grant", error_description: "Token has been expired or revoked." } } : null)));
    assert.deepEqual((await lire(admin, id)).soucis, { gsc: "rompue" });
    assert.equal((await admin.lire("/api/google")).corps.connexion.rompue, true);
    banc.repondreAvec(google());
    await relier(admin);
    assert.equal((await admin.lire("/api/google")).corps.connexion.rompue, false);
    assert.deepEqual([(await lire(admin, id)).soucis, (await lire(admin, id)).ga4], [{}, null]);
  });

  it("n'accepte que les propriétés lisibles par le compte relié", async (t) => {
    const { banc, admin, id } = await preparer(t);
    await relier(admin);
    for (const corps of [{ gsc: "sc-domain:concurrent.example", ga4: null }, { gsc: null, ga4: "properties/999" }, { gsc: "https://autre.example/", ga4: null }, { gsc: null, ga4: "properties/1:runReport?x" }]) {
      assert.equal((await admin.poster(`/api/clients/${id}/google`, corps)).statut, 422, JSON.stringify(corps));
    }
    assert.equal((await banc.db.prepare("SELECT COUNT(*) AS n FROM google_liens").first<{ n: number }>())!.n, 0);
    // Changer de propriété efface les chiffres de l'ancienne.
    await admin.poster(`/api/clients/${id}/google`, { gsc: GSC, ga4: GA4 });
    await lire(admin, id);
    await admin.poster(`/api/clients/${id}/google`, { gsc: null, ga4: null });
    assert.equal((await banc.db.prepare("SELECT COUNT(*) AS n FROM google_vues").first<{ n: number }>())!.n, 0);
  });

  it("ouvre l'onglet au client seulement pour un site relié", async (t) => {
    const { banc, admin, id } = await preparer(t);
    const client = new Visiteur(banc);
    await client.rejoindre(await admin.inviter("Hélène", "client", id));
    const relies = async (): Promise<boolean[]> => (await client.lire("/api/clients")).corps.map((c: { google: boolean }) => c.google);
    assert.deepEqual(await relies(), [false]);
    await relier(admin);
    await admin.poster(`/api/clients/${id}/google`, { gsc: GSC, ga4: GA4 });
    assert.deepEqual(await relies(), [true]);
    assert.equal((await lire(client, id)).ga4!.site.visites, 1062);
    assert.deepEqual([(await client.lire("/api/google")).statut, (await client.lire("/api/google/proprietes")).statut, (await client.poster(`/api/clients/${id}/google`, { gsc: null, ga4: null })).statut], [403, 403, 403]);
  });
});
