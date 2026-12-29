import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { routesAgence } from "../src/serveur/routes/agence.ts";
import { routesClients } from "../src/serveur/routes/clients.ts";
import { routesCompte } from "../src/serveur/routes/compte.ts";
import { routesGoogle } from "../src/serveur/routes/google.ts";
import { routesSuivi } from "../src/serveur/routes/suivi.ts";
import { API, calculer, CleLogicielle, CODE, demarrer, FUITE, ORIGINE, PAGE, sha1, trois, Visiteur, type Banc } from "./outils.ts";

const ROUTES = [...routesCompte, ...routesClients, ...routesSuivi, ...routesGoogle, ...routesAgence];

const CLIENT = { nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: ["Atelier Corvéon"], questions: ["Quel menuisier choisir à Dijon pour un escalier ?"] };

const CHOIX = { sel: "A".repeat(22), preuve: "B".repeat(43) };

describe("Création de compte et mot de passe", () => {
  let banc: Banc;
  let admin: Visiteur;
  before(async () => { banc = await demarrer(); admin = new Visiteur(banc); });
  after(() => banc.fermer());

  it("refuse l'installation sans le bon code, et n'accepte chaque code qu'une fois", async () => {
    const intrus = new Visiteur(banc);
    assert.equal((await intrus.poster("/api/installation", { code: "mauvais", nom: "Intrus", email: "intrus@untold.test", ...CHOIX })).statut, 403);
    const installation = await admin.installer();
    assert.equal(installation.statut, 200);
    assert.equal(installation.corps.codes.length, 8);
    assert.match(installation.corps.codes[0], /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);
    assert.equal((await intrus.installer()).statut, 403);
    // Le propriétaire du compte Cloudflare a changé le code : un nouvel administrateur peut entrer.
    await banc.db.prepare("UPDATE codes_installation SET empreinte = 'ancien'").run();
    assert.equal((await new Visiteur(banc).installer(undefined, "Secours")).statut, 200);
  });

  it("ne crée qu'un compte quand plusieurs installations arrivent ensemble", async (t) => {
    const neuf = await demarrer();
    t.after(() => neuf.fermer());
    const issues = await Promise.all([1, 2, 3].map((i) => new Visiteur(neuf).installer(undefined, `Candidat ${i}`)));
    assert.deepEqual(issues.map((r) => r.statut).sort(), [200, 403, 403]);
    const total = await neuf.db.prepare("SELECT (SELECT COUNT(*) FROM utilisateurs) AS comptes, (SELECT COUNT(*) FROM codes_secours) AS codes, (SELECT COUNT(*) FROM sessions) AS sessions").first();
    assert.deepEqual(total, { comptes: 1, codes: 8, sessions: 1 });
  });

  it("connecte avec l'adresse et le mot de passe, sans dire si une adresse a un compte", async () => {
    const visiteur = new Visiteur(banc);
    assert.equal((await visiteur.connecterAvec(` ${admin.email.toUpperCase()} `, admin.motDePasse)).statut, 200);
    assert.equal((await visiteur.lire("/api/moi")).corps.role, "admin");
    const faux = await new Visiteur(banc).connecterAvec(admin.email, "un autre mot de passe");
    const inconnu = await new Visiteur(banc).connecterAvec("personne@untold.test", "un autre mot de passe");
    assert.deepEqual([faux.statut, faux.corps], [403, { code: "identifiants", message: "Adresse ou mot de passe incorrect." }]);
    assert.deepEqual([inconnu.statut, inconnu.corps], [faux.statut, faux.corps]);
    const sel = async (email: string): Promise<string> => (await visiteur.poster("/api/connexion/sel", { email })).corps.sel;
    assert.match(await sel("personne@untold.test"), /^[A-Za-z0-9_-]{22}$/);
    assert.equal(await sel("personne@untold.test"), await sel("personne@untold.test"), "un faux sel ne change pas d'une demande à l'autre");
    assert.notEqual(await sel("personne@untold.test"), await sel("autre@untold.test"));
    // Seize octets en base64 finissent toujours par A, Q, g ou w. Un faux sel qui finirait autrement se verrait.
    const fins = await Promise.all(Array.from({ length: 40 }, async (_, i) => (await sel(`personne${i}@untold.test`)).at(-1)!));
    assert.deepEqual([...new Set(fins)].sort(), ["A", "Q", "g", "w"]);
  });

  it("ne garde ni mot de passe, ni résultat du calcul, ni jeton de session en clair", async () => {
    const ligne = await banc.db.prepare("SELECT sel, verif FROM utilisateurs WHERE email = ?1").bind(admin.email).first<{ sel: string; verif: string }>();
    assert.notEqual(ligne!.verif, calculer(admin.motDePasse, ligne!.sel));
    const { results } = await banc.db.prepare("SELECT empreinte, cle FROM sessions").all<{ empreinte: string; cle: string }>();
    assert.ok(results.length > 0 && results.every((l) => l.empreinte !== admin.jeton && l.cle.length === 43));
    const codes = await banc.db.prepare("SELECT empreinte FROM codes_secours").all<{ empreinte: string }>();
    assert.ok(codes.results.every((l) => l.empreinte.length === 43));
  });

  it("bloque les essais répétés depuis un endroit, sans enfermer la personne dehors ailleurs", async () => {
    const voleur = new Visiteur(banc);
    voleur.adresse = "198.51.100.9";
    // Douze essais en même temps : le compte est tenu avant la vérification, cinq seulement passent.
    const issues = await Promise.all(Array.from({ length: 12 }, (_, i) => voleur.poster("/api/connexion/mot-de-passe", { email: admin.email, preuve: calculer(`essai ${i}`, "sel") })));
    assert.equal(issues.filter((r) => r.statut === 403).length, 5);
    assert.equal(issues.filter((r) => r.statut === 429).length, 7);
    const bon = await voleur.connecterAvec(admin.email, admin.motDePasse);
    assert.deepEqual([bon.statut, bon.corps.message], [429, "Trop d'essais. Réessayez dans 15 minutes."], "même le bon mot de passe attend");
    assert.equal((await new Visiteur(banc).connecterAvec(admin.email, admin.motDePasse)).statut, 200, "ailleurs, la personne entre");
    const lignes = (await admin.lire("/api/journal")).corps.lignes as Array<{ action: string; cible: string }>;
    assert.deepEqual(lignes.filter((l) => l.action === "connexion_bloquee").map((l) => l.cible), ["Marie"], "un blocage, une ligne");
    await banc.db.prepare("UPDATE essais SET fin = 0").run();
    assert.equal((await voleur.connecterAvec(admin.email, admin.motDePasse)).statut, 200, "passé le délai, l'essai compte de nouveau");
  });

  it("borne aussi les essais dispersés entre de nombreuses adresses", async () => {
    await banc.db.prepare("DELETE FROM essais").run();
    const statuts: number[] = [];
    for (let i = 0; i < 102; i++) {
      const voleur = new Visiteur(banc);
      voleur.adresse = `198.51.${i}.1`;
      statuts.push((await voleur.poster("/api/connexion/mot-de-passe", { email: admin.email, preuve: "C".repeat(43) })).statut);
    }
    assert.deepEqual([statuts.filter((s) => s === 403).length, statuts.filter((s) => s === 429).length], [100, 2]);
    await banc.db.prepare("DELETE FROM essais").run();
  });

  it("compte comme un seul endroit toutes les adresses IPv6 d'un même abonné", async () => {
    const voleur = new Visiteur(banc);
    const essayer = async (ip: string): Promise<number> => {
      voleur.adresse = ip;
      return (await voleur.poster("/api/connexion/mot-de-passe", { email: admin.email, preuve: "C".repeat(43) })).statut;
    };
    const statuts: number[] = [];
    for (const ip of ["2001:db8:0:7::1", "2001:DB8::7:0:0:0:2", "2001:db8:0:7:ffff::9", "2001:db8:0:7:a:b:c:d", "2001:0db8:0000:0007::3", "2001:db8:0:7:1::"]) statuts.push(await essayer(ip));
    assert.deepEqual(statuts, [403, 403, 403, 403, 403, 429]);
    assert.equal(await essayer("2001:db8:0:8::1"), 403, "le voisin garde ses propres essais");
    await banc.db.prepare("DELETE FROM essais").run();
  });

  it("change de mot de passe après confirmation, et ferme les autres sessions", async () => {
    const autre = new Visiteur(banc);
    await autre.connecterAvec(admin.email, admin.motDePasse);
    const sel = "D".repeat(22);
    await banc.db.prepare("UPDATE sessions SET confirmee_le = 0").run();
    assert.equal((await admin.poster("/api/compte/mot-de-passe", { sel, preuve: calculer("nouveau mot de passe", sel) })).corps.code, "confirmation");
    assert.equal((await admin.poster("/api/confirmation/mot-de-passe", { preuve: "E".repeat(43) })).corps.message, "Mot de passe incorrect.");
    const { sel: actuel } = (await admin.poster("/api/connexion/sel", { email: admin.email })).corps;
    assert.equal((await admin.poster("/api/confirmation/mot-de-passe", { preuve: calculer(admin.motDePasse, actuel) })).statut, 200);
    assert.equal((await admin.poster("/api/compte/mot-de-passe", { sel, preuve: calculer("nouveau mot de passe", sel) })).statut, 200);
    assert.equal((await autre.lire("/api/moi")).statut, 401);
    assert.equal((await admin.lire("/api/moi")).statut, 200);
    assert.equal((await new Visiteur(banc).connecterAvec(admin.email, admin.motDePasse)).statut, 403);
    admin.motDePasse = "nouveau mot de passe";
    assert.equal((await new Visiteur(banc).connecterAvec(admin.email, admin.motDePasse)).statut, 200);
  });

  it("ne laisse jamais un compte sans moyen d'entrer", async () => {
    assert.equal((await admin.envoyer("DELETE", "/api/compte/mot-de-passe")).statut, 409, "pas de clé d'accès, le mot de passe reste");
    const cle = new CleLogicielle();
    assert.equal((await admin.ajouterCle(cle)).statut, 200);
    assert.equal((await admin.envoyer("DELETE", "/api/compte/mot-de-passe")).statut, 200);
    assert.equal((await new Visiteur(banc).connecterAvec(admin.email, admin.motDePasse)).statut, 403);
    assert.deepEqual([(await admin.lire("/api/moi")).corps.motDePasse, (await admin.lire("/api/moi")).corps.cles], [false, 1]);
    const { cles } = (await admin.lire("/api/compte")).corps as { cles: Array<{ id: string }> };
    assert.equal((await admin.envoyer("DELETE", `/api/compte/cles/${cles[0]!.id}`)).statut, 409, "la dernière clé reste aussi");
    assert.equal((await new Visiteur(banc).connecter(cle)).statut, 200);
    const sel = "F".repeat(22);
    assert.equal((await admin.poster("/api/compte/mot-de-passe", { sel, preuve: calculer(admin.motDePasse, sel) })).statut, 200);
    assert.equal((await admin.envoyer("DELETE", `/api/compte/cles/${cles[0]!.id}`)).statut, 200, "avec un mot de passe, la clé peut partir");
  });

  it("change d'adresse, et refuse celle d'un autre compte ou une adresse mal formée", async () => {
    const autre = (await admin.lire("/api/equipe")).corps.comptes.find((c: { nom: string }) => c.nom === "Secours").email as string;
    assert.equal((await admin.envoyer("PATCH", "/api/compte", { email: autre })).statut, 409);
    for (const email of ["marie", "marie@", "marie@untold", "ma rie@untold.test", "<b>@untold.test"]) assert.equal((await admin.envoyer("PATCH", "/api/compte", { email })).statut, 422, email);
    assert.equal((await admin.envoyer("PATCH", "/api/compte", { email: "Marie.Nouvelle@Untold.test" })).statut, 200);
    assert.equal((await new Visiteur(banc).connecterAvec("marie.nouvelle@untold.test", admin.motDePasse)).statut, 200);
  });

  it("interroge la liste des mots de passe fuités sans jamais donner le mot de passe", async () => {
    const empreinte = sha1(FUITE);
    const { statut, corps } = await new Visiteur(banc).poster("/api/mot-de-passe/fuites", { debut: empreinte.slice(0, 5) });
    assert.equal(statut, 200);
    assert.ok(corps.suites.includes(`${empreinte.slice(5)}:`));
    for (const debut of ["abcde", empreinte, "../..", ""]) assert.equal((await new Visiteur(banc).poster("/api/mot-de-passe/fuites", { debut })).statut, 422, debut);
  });
});

describe("Sessions liées au navigateur", () => {
  let banc: Banc;
  let admin: Visiteur;
  before(async () => { banc = await demarrer(); admin = new Visiteur(banc); await admin.installer(); });
  after(() => banc.fermer());

  it("refuse un jeton de session volé, avec ou sans autre clé", async () => {
    const voleur = new Visiteur(banc);
    voleur.jeton = admin.jeton;
    assert.equal((await voleur.lire("/api/clients")).statut, 401);
    assert.equal((await admin.envoyer("GET", "/api/clients", undefined, { dpop: "" })).statut, 401);
    assert.equal((await admin.envoyer("GET", "/api/clients", undefined, { authorization: "" })).statut, 401);
    assert.equal((await admin.lire("/api/clients")).statut, 200);
  });

  it("refuse une preuve faite pour une autre requête, trop vieille ou falsifiée", async () => {
    const essayer = async (change: Record<string, unknown>): Promise<string> =>
      (await admin.envoyer("GET", "/api/clients", undefined, { dpop: admin.preuve("GET", "/api/clients", change) })).corps.code;
    const maintenant = Math.floor(Date.now() / 1000);
    assert.equal(await essayer({ htm: "DELETE" }), "preuve");
    assert.equal(await essayer({ htu: `${API}/api/reglages` }), "preuve");
    assert.equal(await essayer({ htu: "https://pirate.example/api/clients" }), "preuve");
    assert.equal(await essayer({ jti: "" }), "preuve");
    assert.equal(await essayer({ ath: "x".repeat(43) }), "non_connecte");
    assert.equal(await essayer({ iat: maintenant - 300 }), "horloge");
    assert.equal(await essayer({ iat: maintenant + 300 }), "horloge");
    assert.equal(await essayer({ iat: "bientôt" }), "horloge");
    const [tete, corps, signature] = admin.preuve("GET", "/api/clients").split(".") as [string, string, string];
    const lire = JSON.parse(Buffer.from(tete, "base64url").toString());
    const refaite = (t: unknown): string => `${Buffer.from(JSON.stringify(t)).toString("base64url")}.${corps}.${signature}`;
    for (const dpop of [
      `${tete}.${corps}.${"A".repeat(86)}`, `${tete}.${corps}`, "...", "é.é.é", "x".repeat(2000), refaite({ ...lire, alg: "none" }), refaite({ ...lire, typ: "JWT" }),
      refaite({ ...lire, jwk: { ...lire.jwk, d: "x" } }), refaite({ ...lire, jwk: { kty: "oct", k: "secret" } }), refaite(null),
    ]) assert.equal((await admin.envoyer("GET", "/api/clients", undefined, { dpop: Buffer.from(dpop).toString("latin1") })).statut, 401, dpop.slice(0, 40));
  });

  it("donne son heure à un appareil déréglé, pour que l'interface se recale", async () => {
    const { corps } = await admin.envoyer("GET", "/api/moi", undefined, { dpop: admin.preuve("GET", "/api/moi", { iat: 1_000_000 }) });
    assert.ok(Math.abs(corps.maintenant - Date.now()) < 60_000);
  });

  it("ferme la session côté serveur à la déconnexion", async () => {
    const visiteur = new Visiteur(banc);
    await visiteur.connecterAvec(admin.email, admin.motDePasse);
    assert.equal((await visiteur.poster("/api/deconnexion")).statut, 200);
    assert.equal((await visiteur.lire("/api/moi")).statut, 401);
  });

  it("ferme les sessions inactives ou expirées", async () => {
    const visiteur = new Visiteur(banc);
    await visiteur.connecterAvec(admin.email, admin.motDePasse);
    await banc.db.prepare("UPDATE sessions SET vue_le = vue_le - 9 * 3600000").run();
    assert.equal((await visiteur.lire("/api/moi")).statut, 401);
  });
});

describe("Clés d'accès et codes de secours", () => {
  let banc: Banc;
  let admin: Visiteur;
  const cleAdmin = new CleLogicielle();
  before(async () => { banc = await demarrer(); admin = new Visiteur(banc); await admin.installer(cleAdmin); });
  after(() => banc.fermer());

  it("connecte avec la clé d'accès et refuse une signature rejouée", async () => {
    const visiteur = new Visiteur(banc);
    const { defi, options } = (await visiteur.poster("/api/connexion/options")).corps;
    const reponse = cleAdmin.signer(options);
    assert.equal((await visiteur.poster("/api/connexion/verifier", { defi, reponse })).statut, 200);
    assert.equal((await visiteur.lire("/api/moi")).corps.role, "admin");
    visiteur.jeton = null;
    assert.equal((await visiteur.poster("/api/connexion/verifier", { defi, reponse })).statut, 400);
  });

  it("refuse une clé inconnue, une autre origine et une personne non vérifiée", async () => {
    assert.equal((await new Visiteur(banc).connecter(new CleLogicielle())).statut, 400);
    cleAdmin.origine = "https://untold.test.pirate.example";
    assert.equal((await new Visiteur(banc).connecter(cleAdmin)).statut, 400);
    cleAdmin.origine = API;
    assert.equal((await new Visiteur(banc).connecter(cleAdmin)).statut, 400, "seule l'adresse de l'interface compte");
    cleAdmin.origine = ORIGINE;
    cleAdmin.verifieLaPersonne = false;
    assert.equal((await new Visiteur(banc).connecter(cleAdmin)).statut, 400);
    cleAdmin.verifieLaPersonne = true;
  });

  it("refuse un défi falsifié, émis pour un autre usage ou demandé par un autre navigateur", async () => {
    const visiteur = new Visiteur(banc);
    const { defi, options } = (await visiteur.poster("/api/connexion/options")).corps;
    assert.equal((await visiteur.poster("/api/connexion/verifier", { defi: `${defi.slice(0, -3)}AAA`, reponse: cleAdmin.signer(options) })).statut, 400);
    assert.equal((await new Visiteur(banc).poster("/api/connexion/verifier", { defi, reponse: cleAdmin.signer(options) })).statut, 400);
    const confirmation = (await admin.poster("/api/confirmation/options")).corps;
    admin.jeton = [admin.jeton, (admin.jeton = null)][0]!;
    assert.equal((await admin.poster("/api/connexion/verifier", { defi: confirmation.defi, reponse: cleAdmin.signer(confirmation.options) })).statut, 400);
  });

  it("limite un code de secours au choix d'un nouveau mot de passe ou d'une nouvelle clé", async () => {
    const { codes } = (await admin.poster("/api/compte/codes")).corps;
    const visiteur = new Visiteur(banc);
    assert.equal((await visiteur.poster("/api/connexion/secours", { code: codes[0].toLowerCase() })).statut, 200);
    assert.equal((await visiteur.lire("/api/moi")).corps.restreinte, true);
    assert.equal((await visiteur.lire("/api/clients")).statut, 403);
    assert.equal((await visiteur.lire("/api/reglages")).statut, 403);
    assert.equal((await new Visiteur(banc).poster("/api/connexion/secours", { code: codes[0] })).statut, 403, "un code ne sert qu'une fois");
    const sel = "G".repeat(22);
    assert.equal((await visiteur.poster("/api/compte/mot-de-passe", { sel, preuve: calculer("retrouvé après la perte", sel) })).statut, 200);
    assert.equal((await visiteur.lire("/api/clients")).statut, 200);
    assert.equal((await admin.lire("/api/moi")).statut, 401, "la session de l'appareil perdu se ferme");
    admin.motDePasse = "retrouvé après la perte";
    assert.equal((await admin.connecterAvec(admin.email, admin.motDePasse)).statut, 200);
    const autre = new Visiteur(banc);
    await autre.poster("/api/connexion/secours", { code: codes[1] });
    const nouvelle = new CleLogicielle();
    assert.equal((await autre.ajouterCle(nouvelle, "Nouveau")).statut, 200);
    assert.equal((await autre.lire("/api/clients")).statut, 200);
    assert.equal((await new Visiteur(banc).connecter(nouvelle)).statut, 200);
    assert.equal((await admin.connecter(cleAdmin)).statut, 200);
  });

  it("redemande l'identité pour une action sensible après dix minutes", async () => {
    await banc.db.prepare("UPDATE sessions SET confirmee_le = confirmee_le - 700000").run();
    const refus = await admin.envoyer("PATCH", "/api/reglages", { plafond: 10 });
    assert.deepEqual([refus.statut, refus.corps.code], [403, "confirmation"]);
    const { defi, options } = (await admin.poster("/api/confirmation/options")).corps;
    assert.equal((await admin.poster("/api/confirmation/verifier", { defi, reponse: cleAdmin.signer(options) })).statut, 200);
    assert.equal((await admin.envoyer("PATCH", "/api/reglages", { plafond: 10 })).statut, 200);
  });
});

describe("Départ d'une personne, perte d'un appareil", () => {
  let banc: Banc;
  let admin: Visiteur;
  before(async () => { banc = await demarrer(); admin = new Visiteur(banc); await admin.installer(); });
  after(() => banc.fermer());
  const inviter = async (nom: string, role: string): Promise<{ visiteur: Visiteur; cle: CleLogicielle; codes: string[]; id: string }> => {
    const jeton = await admin.inviter(nom, role);
    const visiteur = new Visiteur(banc);
    const cle = new CleLogicielle();
    const { codes } = (await visiteur.rejoindre(jeton, cle)).corps;
    const { comptes } = (await admin.lire("/api/equipe")).corps as { comptes: Array<{ id: string; nom: string }> };
    return { visiteur, cle, codes, id: comptes.find((c) => c.nom === nom)!.id };
  };

  it("annule les invitations et les liens de partage d'un compte désactivé ou supprimé", async () => {
    const client = (await admin.poster("/api/clients", CLIENT)).corps.id;
    for (const [nom, couper] of [["Sortant", "PATCH"], ["Partie", "DELETE"]] as const) {
      const { visiteur, id } = await inviter(nom, "admin");
      const porte = await visiteur.inviter("Camille", "admin");
      const lien = (await visiteur.poster(`/api/clients/${client}/partages`, { jours: 90 })).corps.jeton;
      assert.equal((await new Visiteur(banc).poster("/api/rapport", { jeton: lien, periode: "dernier" })).statut, 200);
      assert.equal((await admin.envoyer(couper, `/api/equipe/${id}`, couper === "PATCH" ? { actif: false } : undefined)).statut, 200);
      assert.equal((await new Visiteur(banc).rejoindre(porte)).statut, 404, `invitation, ${nom}`);
      assert.equal((await new Visiteur(banc).poster("/api/rapport", { jeton: lien, periode: "dernier" })).statut, 404, `lien, ${nom}`);
    }
  });

  it("ferme la session d'un appareil perdu quand sa clé est retirée", async () => {
    const { visiteur: vole, cle } = await inviter("Victime", "admin");
    const autre = new Visiteur(banc);
    await autre.connecter(cle);
    await autre.ajouterCle(new CleLogicielle(), "Neuf");
    const { cles } = (await autre.lire("/api/compte")).corps as { cles: Array<{ id: string; nom: string }> };
    assert.equal((await vole.lire("/api/equipe")).statut, 200);
    assert.equal((await autre.envoyer("DELETE", `/api/compte/cles/${cles.find((c) => c.nom !== "Neuf")!.id.slice(0, 64)}`)).statut, 200);
    assert.equal((await vole.lire("/api/equipe")).statut, 401);
    assert.equal((await autre.lire("/api/equipe")).statut, 200);
  });

  it("laisse revenir avec un code de secours même après dix clés", async () => {
    const { visiteur, codes } = await inviter("Dix clés", "membre");
    for (let i = 0; i < 9; i++) assert.equal((await visiteur.ajouterCle(new CleLogicielle(), `A${i}`)).statut, 200);
    assert.equal((await visiteur.poster("/api/compte/cles/options")).statut, 409);
    const perdu = new Visiteur(banc);
    await perdu.poster("/api/connexion/secours", { code: codes[0] });
    assert.equal((await perdu.ajouterCle(new CleLogicielle(), "Neuf")).statut, 200);
    assert.equal((await perdu.lire("/api/clients")).statut, 200);
  });

  it("rend l'accès par un lien quand le mot de passe est oublié, une seule fois", async () => {
    const { visiteur, id, cle, codes } = await inviter("Oubli", "membre");
    const lien = async (): Promise<string> => (await admin.poster(`/api/equipe/${id}/mot-de-passe`)).corps.jeton;
    const premier = await lien();
    const second = await lien();
    const choisir = (motDePasse: string, sel = "H".repeat(22)) => ({ email: null, sel, preuve: calculer(motDePasse, sel) });
    assert.equal((await new Visiteur(banc).poster("/api/invitation", { jeton: premier })).statut, 404, "un nouveau lien remplace le précédent");
    assert.deepEqual((await new Visiteur(banc).poster("/api/invitation", { jeton: second })).corps, { nom: "Oubli", role: "membre", client: null, email: visiteur.email, motDePasse: true });
    const issues = await Promise.all([1, 2, 3].map((i) => new Visiteur(banc).poster("/api/invitation/accepter", { jeton: second, ...choisir(`choix numéro ${i}`) })));
    assert.deepEqual(issues.map((r) => r.statut).sort(), [200, 404, 404]);
    assert.equal((await visiteur.lire("/api/moi")).statut, 401, "les sessions ouvertes se ferment");
    // Rien de ce qu'un intrus aurait laissé ou relevé ne doit encore ouvrir le compte.
    assert.equal((await new Visiteur(banc).connecter(cle)).statut, 400, "une clé d'accès d'avant ne sert plus");
    assert.equal((await new Visiteur(banc).poster("/api/connexion/secours", { code: codes[0] })).statut, 403, "un ancien code non plus");
    const neufs = issues.find((r) => r.statut === 200)!.corps.codes as string[];
    assert.equal(neufs.length, 8);
    assert.equal((await new Visiteur(banc).poster("/api/connexion/secours", { code: neufs[0] })).statut, 200);
    const gagnant = issues.findIndex((r) => r.statut === 200) + 1;
    assert.equal((await new Visiteur(banc).connecterAvec(visiteur.email, `choix numéro ${gagnant}`)).statut, 200);
    const tardif = await lien();
    assert.equal((await admin.envoyer("PATCH", `/api/equipe/${id}`, { actif: false })).statut, 200);
    assert.equal((await new Visiteur(banc).poster("/api/invitation/accepter", { jeton: tardif, ...choisir("trop tard pour entrer") })).statut, 404);
    assert.equal((await admin.poster(`/api/equipe/${id}/mot-de-passe`)).statut, 404, "pas de lien pour un compte désactivé");
  });

  it("demande la confirmation avant de créer la clé d'un nouvel appareil, pas après", async () => {
    await banc.db.prepare("UPDATE sessions SET confirmee_le = 0").run();
    assert.equal((await admin.poster("/api/compte/cles/options")).corps.code, "confirmation");
    await banc.db.prepare("UPDATE sessions SET confirmee_le = ?1").bind(Date.now()).run();
  });

  it("laisse lire les pages quand le quota d'écriture du jour est épuisé", async () => {
    const id = (await admin.lire("/api/clients")).corps[0].id;
    await banc.db.prepare("UPDATE sessions SET vue_le = vue_le - 360000").run();
    await banc.db.prepare("CREATE TRIGGER q1 BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'exceeded daily row write limit'); END").run();
    await banc.db.prepare("CREATE TRIGGER q2 BEFORE INSERT ON vues BEGIN SELECT RAISE(ABORT, 'exceeded daily row write limit'); END").run();
    assert.equal((await admin.lire("/api/clients")).statut, 200);
    assert.equal((await admin.lire(`/api/clients/${id}/pointage`)).statut, 200);
    await banc.db.batch([banc.db.prepare("DROP TRIGGER q1"), banc.db.prepare("DROP TRIGGER q2")]);
  });
});

describe("Requêtes venues d'ailleurs", () => {
  let banc: Banc;
  let admin: Visiteur;
  before(async () => { banc = await demarrer(); admin = new Visiteur(banc); await admin.installer(); });
  after(() => banc.fermer());

  it("refuse une requête d'un autre site, et ne lui laisse rien lire", async () => {
    for (const origin of ["https://pirate.example", "null", "http://untold.test", "https://untold.test.pirate.example", API]) {
      for (const [methode, corps] of [["GET", undefined], ["POST", CLIENT]] as const) {
        const { statut, entetes } = await admin.envoyer(methode, "/api/clients", corps, { origin });
        assert.equal(statut, 403, `${methode} depuis ${origin}`);
        assert.equal(entetes.get("access-control-allow-origin"), null);
      }
    }
    const bon = await admin.lire("/api/clients");
    assert.deepEqual([bon.statut, bon.entetes.get("access-control-allow-origin"), bon.entetes.get("access-control-allow-credentials")], [200, ORIGINE, null]);
    assert.equal((await admin.envoyer("POST", "/api/clients", CLIENT, { "content-type": "text/plain" })).statut, 415);
  });

  it("répond aux questions préalables du navigateur pour l'interface seule", async () => {
    const demander = (origin: string): Promise<Response> => banc.mf.dispatchFetch(`${API}/api/clients`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "PATCH" } }) as unknown as Promise<Response>;
    const bon = await demander(ORIGINE);
    assert.deepEqual([bon.status, bon.headers.get("access-control-allow-origin"), bon.headers.get("access-control-allow-headers")], [204, ORIGINE, "authorization, content-type, dpop"]);
    const mauvais = await demander("https://pirate.example");
    assert.deepEqual([mauvais.status, mauvais.headers.get("access-control-allow-origin")], [403, null]);
  });

  it("accepte aussi une interface servie à la même adresse que l'API", async (t) => {
    const ensemble = await demarrer({ variables: { INTERFACE: `${API}/` } });
    t.after(() => ensemble.fermer());
    const lire = (entetes: Record<string, string>): Promise<{ statut: number; corps: { code: string } }> => {
      const v = new Visiteur(ensemble);
      return ensemble.mf.dispatchFetch(`${API}/api/moi`, { headers: { dpop: v.preuve("GET", "/api/moi"), ...entetes } } as never).then(async (r) => ({ statut: r.status, corps: await r.json() as { code: string } }));
    };
    assert.equal((await lire({ "sec-fetch-site": "same-origin" })).corps.code, "non_connecte");
    assert.equal((await lire({ "sec-fetch-site": "cross-site" })).corps.code, "provenance");
    assert.equal((await lire({})).corps.code, "provenance");
  });

  it("renvoie vers l'application une personne qui ouvre l'adresse de l'API", async () => {
    const reponse = await banc.mf.dispatchFetch(`${API}/`, { redirect: "manual" } as never);
    assert.deepEqual([reponse.status, reponse.headers.get("location")], [302, PAGE]);
  });

  it("borne la taille des envois et refuse les champs non prévus", async () => {
    assert.equal((await admin.poster("/api/clients", { ...CLIENT, questions: ["x".repeat(70_000)] })).statut, 413);
    assert.equal((await admin.poster("/api/clients", { ...CLIENT, role: "admin" })).statut, 422);
    assert.equal((await admin.poster("/api/clients", { ...CLIENT, domaines: ["javascript:alert(1)"] })).statut, 422);
  });

  it("envoie les en-têtes de protection sur chaque réponse, erreurs comprises", async () => {
    for (const chemin of ["/api/clients", "/api/inconnue"]) {
      const { entetes } = await admin.lire(chemin);
      assert.match(entetes.get("content-security-policy")!, /default-src 'none'/);
      assert.equal(entetes.get("cache-control"), "no-store");
      assert.equal(entetes.get("x-content-type-options"), "nosniff");
      assert.equal(entetes.get("referrer-policy"), "no-referrer");
      assert.match(entetes.get("strict-transport-security")!, /max-age=63072000/);
    }
  });

  it("freine les essais répétés sur la connexion", async () => {
    const serre = await demarrer({ limites: 5 });
    const visiteur = new Visiteur(serre);
    const statuts: number[] = [];
    for (let i = 0; i < 8; i++) statuts.push((await visiteur.poster("/api/connexion/options")).statut);
    assert.ok(statuts.includes(429), statuts.join(","));
    await serre.fermer();
  });

  it("refuse de fonctionner avec un secret trop court ou sans l'adresse de l'interface", async () => {
    for (const variables of [{ SECRET_APPLICATION: "court" }, { INTERFACE: "" }, { INTERFACE: "http://untold.test/" }, { INTERFACE: "untold.test" }]) {
      const fragile = await demarrer({ variables });
      assert.equal((await new Visiteur(fragile).poster("/api/connexion/options")).statut, 503, JSON.stringify(variables));
      await fragile.fermer();
    }
  });
});

describe("Droits de chaque rôle", () => {
  let banc: Banc;
  const visiteurs: Record<string, Visiteur> = {};
  let tessandrel = "";
  let lormeval = "";
  let questionLormeval = "";

  before(async () => {
    banc = await demarrer();
    banc.repondreAvec(trois("La **Menuiserie Tessandrel** et le Cabinet Lormeval sont cités.", [{ url: "https://tessandrel.example/escaliers", title: "Escaliers" }]));
    const admin = (visiteurs.admin = new Visiteur(banc));
    await admin.installer();
    tessandrel = (await admin.poster("/api/clients", CLIENT)).corps.id;
    lormeval = (await admin.poster("/api/clients", { ...CLIENT, nom: "Cabinet Lormeval", domaines: ["lormeval.example"] })).corps.id;
    for (const id of [tessandrel, lormeval]) await admin.poster(`/api/clients/${id}/releves`);
    for (let i = 0; i < 4; i++) await banc.passer();
    questionLormeval = (await admin.lire(`/api/clients/${lormeval}`)).corps.questions[0].id;
    for (const [nom, role, clientId] of [["Paul", "membre", null], ["Client Tessandrel", "client", tessandrel]] as const) {
      const jeton = await admin.inviter(nom, role, clientId);
      visiteurs[role] = new Visiteur(banc);
      assert.equal((await visiteurs[role].rejoindre(jeton)).statut, 200);
      assert.equal((await new Visiteur(banc).rejoindre(jeton)).statut, 404, "une invitation ne sert qu'une fois");
    }
    visiteurs.anonyme = new Visiteur(banc);
  });
  after(() => banc.fermer());

  it("applique la grille d'accès à toutes les routes", async () => {
    const id = (): string => tessandrel;
    await banc.db.prepare("INSERT INTO concurrents_geo (id, client_id, cle, nom, cree_le) VALUES ('geo-tessandrel', ?1, 'charpentes dourlhac', 'Charpentes Dourlhac', 1)").bind(tessandrel).run();
    // Pour chaque route : les rôles admis. Les autres doivent recevoir 401, 403 ou 404.
    const grille: Array<[string, string, string[], unknown?]> = [
      ["GET", "/api/moi", ["admin", "membre", "client"]],
      ["GET", "/api/compte", ["admin", "membre", "client"]],
      ["GET", "/api/clients", ["admin", "membre", "client"]],
      ["GET", `/api/clients/${id()}`, ["admin", "membre"]],
      ["GET", `/api/clients/${id()}/pointage`, ["admin", "membre", "client"]],
      ["GET", `/api/clients/${id()}/sources`, ["admin", "membre", "client"]],
      ["GET", `/api/clients/${id()}/avancement`, ["admin", "membre", "client"]],
      ["GET", `/api/clients/${id()}/ecart`, ["admin", "membre", "client"]],
      ["GET", `/api/clients/${id()}/releves`, ["admin", "membre", "client"]],
      ["GET", `/api/clients/${id()}/export`, ["admin", "membre", "client"]],
      ["GET", `/api/clients/${id()}/partages`, ["admin", "membre"]],
      ["PATCH", `/api/clients/${id()}`, ["admin", "membre"], { ville: "Dijon" }],
      ["POST", `/api/clients/${id()}/questions`, ["admin", "membre"], { textes: ["Une question de plus pour Dijon ?"], theme: null }],
      ["POST", `/api/clients/${id()}/marques`, ["admin", "membre"], { nom: "Maison Aubrelin", variantes: [], domaines: [], casse: false }],
      ["PATCH", `/api/clients/${id()}/concurrents-geo/geo-tessandrel`, ["admin", "membre"], { ecarte: true }],
      ["POST", `/api/clients/${id()}/partages`, ["admin", "membre"], { jours: 7 }],
      ["GET", `/api/clients/${id()}/performance`, ["admin", "membre", "client"]],
      ["POST", `/api/clients/${id()}/google`, ["admin", "membre"], { gsc: null, ga4: null }],
      ["GET", "/api/google", ["admin", "membre"]],
      ["POST", "/api/google/accord", ["admin"]],
      ["GET", "/api/depenses", ["admin", "membre"]],
      ["GET", "/api/equipe", ["admin"]],
      ["GET", "/api/reglages", ["admin"]],
      ["GET", "/api/journal", ["admin"]],
      ["PATCH", "/api/reglages", ["admin"], { agence: "Agence test" }],
      ["POST", "/api/equipe/invitations", ["admin"], { nom: "Test", role: "membre", projetId: null }],
      ["POST", "/api/reglages/cles/chatgpt", ["admin"]],
    ];
    for (const [methode, chemin, admis, corps] of grille) {
      for (const [role, visiteur] of Object.entries(visiteurs)) {
        const { statut } = await visiteur.envoyer(methode, chemin, corps);
        if (admis.includes(role)) assert.equal(statut, 200, `${role} ${methode} ${chemin}`);
        else assert.ok([401, 403, 404].includes(statut), `${role} ${methode} ${chemin} a reçu ${statut}`);
      }
    }
  });

  it("ferme chaque route, sans exception, aux rôles qu'elle n'admet pas", async () => {
    assert.deepEqual(ROUTES.filter((r) => r.acces === "public").map((r) => r.chemin).sort(), [
      "/api/connexion/mot-de-passe", "/api/connexion/options", "/api/connexion/secours", "/api/connexion/sel", "/api/connexion/verifier",
      "/api/installation", "/api/invitation", "/api/invitation/accepter", "/api/mot-de-passe/fuites", "/api/rapport",
    ]);
    const viser = (chemin: string, client: string): string => chemin.replace(":clientId", client).replace(/:[a-zA-Z]+/g, "inconnu");
    for (const { methode, chemin, acces } of ROUTES) {
      if (acces === "public") continue;
      const essayer = async (role: string, client: string): Promise<number> => (await visiteurs[role]!.envoyer(methode, viser(chemin, client))).statut;
      assert.equal(await essayer("anonyme", tessandrel), 401, `anonyme ${methode} ${chemin}`);
      if (acces === "session") continue;
      for (const role of ["membre", "client"] as const) {
        if (!acces.includes(role)) assert.equal(await essayer(role, tessandrel), 403, `${role} ${methode} ${chemin}`);
      }
      if (chemin.includes(":clientId")) assert.ok([403, 404].includes(await essayer("client", lormeval)), `client d'un autre, ${methode} ${chemin}`);
    }
  });

  it("cache les autres clients à un compte client", async () => {
    const { client } = visiteurs as { client: Visiteur };
    assert.deepEqual((await client.lire("/api/clients")).corps.map((l: { id: string }) => l.id), [tessandrel]);
    for (const suite of ["pointage", "sources", "avancement", "export", "ecart", "releves", `questions/${questionLormeval}`, "pages?domaine=tessandrel.example"]) {
      assert.equal((await client.lire(`/api/clients/${lormeval}/${suite}`)).statut, 404, suite);
    }
    // Un nom relevé chez un client ne se modifie pas en passant par la fiche d'un autre.
    assert.equal((await visiteurs.admin!.envoyer("PATCH", `/api/clients/${lormeval}/concurrents-geo/geo-tessandrel`, { ecarte: false })).statut, 404);
    // Bon client dans l'adresse, mais question d'un autre : introuvable aussi.
    assert.equal((await client.lire(`/api/clients/${tessandrel}/questions/${questionLormeval}`)).statut, 404);
  });

  it("ne montre à un compte client ni les coûts, ni les pistes de travail, ni la raison d'un relevé coupé", async () => {
    await banc.db.batch([
      banc.db.prepare("UPDATE releves SET motif = 'plafond', statut = 'interrompu' WHERE client_id = ?1").bind(tessandrel),
      banc.db.prepare(`UPDATE reponses SET geo = '[{"k":"boiseries vermandel","n":"Boiseries Vermandel","p":4}]'`),
      banc.db.prepare("INSERT INTO concurrents_geo (id, client_id, cle, nom, cree_le) VALUES ('g1', ?1, 'boiseries vermandel', 'Boiseries Vermandel', 1)").bind(tessandrel),
      banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1"),
    ]);
    const agence = (await visiteurs.admin!.lire(`/api/clients/${tessandrel}/pointage`)).corps;
    assert.deepEqual([agence.geo.marques.find((m: { suivie: boolean }) => !m.suivie).nom, agence.releve.motif], ["Boiseries Vermandel", "plafond"]);
    const question = agence.questions[0].id as string;
    assert.deepEqual((await visiteurs.admin!.lire(`/api/clients/${tessandrel}/questions/${question}`)).corps.geo, [{ id: "g1", nom: "Boiseries Vermandel" }]);
    const vues = await Promise.all(["/pointage", "/sources", "/avancement", "/export", `/questions/${question}`].map((v) => visiteurs.client!.lire(`/api/clients/${tessandrel}${v}`)));
    assert.ok(vues.every((v) => v.statut === 200));
    const liste = await visiteurs.client!.lire("/api/clients");
    assert.ok(!/cout|plafond|jetons|Vermandel/i.test(JSON.stringify([...vues, liste].map((v) => v.corps))));
  });

  it("réserve le budget d'un client aux administrateurs", async () => {
    const chemin = `/api/clients/${tessandrel}`;
    assert.equal((await visiteurs.admin!.envoyer("PATCH", chemin, { plafond: 2 })).statut, 200);
    assert.equal((await visiteurs.membre!.envoyer("PATCH", chemin, { plafond: null })).statut, 403);
    assert.equal((await visiteurs.membre!.envoyer("PATCH", chemin, { ville: "Beaune" })).statut, 200);
    assert.equal((await visiteurs.admin!.lire(chemin)).corps.plafond, 2);
  });

  it("coupe l'accès dès qu'un compte est désactivé, et garde toujours un administrateur", async () => {
    const admin = visiteurs.admin!;
    const { comptes } = (await admin.lire("/api/equipe")).corps as { comptes: Array<{ id: string; nom: string; role: string }> };
    const paul = comptes.find((c) => c.nom === "Paul")!;
    const marie = comptes.find((c) => c.nom === "Marie")!;
    assert.equal((await admin.envoyer("PATCH", `/api/equipe/${paul.id}`, { actif: false })).statut, 200);
    assert.equal((await visiteurs.membre!.lire("/api/clients")).statut, 401);
    assert.equal((await admin.envoyer("PATCH", `/api/equipe/${marie.id}`, { actif: false })).statut, 409);
    assert.equal((await admin.envoyer("DELETE", `/api/equipe/${marie.id}`)).statut, 409);
  });

  it("laisse supprimer un administrateur désactivé, et n'ouvre qu'un compte par invitation", async () => {
    const admin = visiteurs.admin!;
    const jeton = await admin.inviter("Ancien", "admin");
    const issues = await Promise.all([1, 2, 3].map(() => new Visiteur(banc).rejoindre(jeton)));
    assert.deepEqual(issues.map((r) => r.statut).sort(), [200, 404, 404]);
    const { comptes } = (await admin.lire("/api/equipe")).corps as { comptes: Array<{ id: string; nom: string; motDePasse: boolean }> };
    const anciens = comptes.filter((c) => c.nom === "Ancien");
    assert.deepEqual(anciens.map((c) => c.motDePasse), [true]);
    assert.equal((await admin.envoyer("PATCH", `/api/equipe/${anciens[0]!.id}`, { actif: false })).statut, 200);
    assert.equal((await admin.envoyer("DELETE", `/api/equipe/${anciens[0]!.id}`)).statut, 200);
    assert.equal((await admin.envoyer("DELETE", `/api/equipe/${anciens[0]!.id}`)).statut, 404);
  });

  it("ouvre un rapport partagé sans compte, jusqu'à sa révocation", async () => {
    const admin = visiteurs.admin!;
    const { jeton } = (await admin.poster(`/api/clients/${tessandrel}/partages`, { jours: 7 })).corps;
    const rapport = await visiteurs.anonyme!.poster("/api/rapport", { jeton, periode: "dernier" });
    assert.equal(rapport.statut, 200);
    assert.equal(rapport.corps.pointage.client.nom, "Menuiserie Tessandrel");
    assert.ok(!JSON.stringify(rapport.corps).includes("Lormeval"));
    const stockes = await banc.db.prepare("SELECT empreinte FROM partages").all<{ empreinte: string }>();
    assert.ok(stockes.results.every((l) => l.empreinte !== jeton));
    const partages = (await admin.lire(`/api/clients/${tessandrel}/partages`)).corps as Array<{ id: string }>;
    for (const { id } of partages) assert.equal((await admin.envoyer("DELETE", `/api/clients/${tessandrel}/partages/${id}`)).statut, 200);
    assert.equal((await visiteurs.anonyme!.poster("/api/rapport", { jeton, periode: "dernier" })).statut, 404);
  });

  it("n'expose aucune clé API et tient un journal que l'on ne peut pas réécrire", async () => {
    const reglages = JSON.stringify((await visiteurs.admin!.lire("/api/reglages")).corps);
    assert.ok(!/sk-test|AIzaTest|sk-ant/.test(reglages));
    const journal = (await visiteurs.admin!.lire("/api/journal")).corps.lignes as Array<{ action: string; origine: string }>;
    for (const action of ["installation", "client_cree", "invitation_creee", "partage_cree", "compte_desactive"]) assert.ok(journal.some((l) => l.action === action), action);
    assert.ok(journal.every((l) => !l.origine.includes("203.0.113")), "l'adresse n'apparaît pas en clair");
    await assert.rejects(banc.db.prepare("UPDATE journal SET auteur = 'autre'").run());
  });
});
