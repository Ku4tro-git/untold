// Parcours réel dans Chrome, avec une clé d'accès virtuelle. À lancer à la main, avec Playwright installé à part :
//   npm install --no-save playwright && npx playwright install chrome && npm run parcours
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { CODE, demarrer, FUITE } from "./outils.ts";
import { PAGE_LOCALE, servir } from "../src/demo/local.ts";
import { PROPRIETES } from "../src/demo/google.ts";
import { laisserTrier, moteursFictifs, semer } from "../src/demo/semer.ts";

const CAPTURES = process.env.CAPTURES ?? "/tmp/captures";
mkdirSync(CAPTURES, { recursive: true });
const navigateur = await chromium.launch({
  ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }),
  args: process.getuid?.() === 0 ? ["--no-sandbox"] : [],
});
const problemes = [];
const verifier = (condition, texte) => { console.log(`${condition ? "ok " : "NON"} ${texte}`); if (!condition) problemes.push(texte); };

/** Adresse d'une page de l'application, comme dans la barre du navigateur. */
const vers = (chemin) => `${PAGE_LOCALE}#${chemin}`;
/** L'adresse ne change que par son ancre : on recharge pour repartir d'une page neuve. */
const aller = async (page, chemin) => { await page.goto(vers(chemin)); await page.reload(); };
const MOT_DE_PASSE = "falaise tambour cerise lundi";

async function ouvrir(options = {}) {
  const contexte = await navigateur.newContext({ viewport: { width: 1360, height: 900 }, locale: "fr-FR", timezoneId: "Europe/Paris", ...options });
  await contexte.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(PAGE_LOCALE).origin });
  const page = await contexte.newPage();
  page.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/status of (401|403|404)/.test(m.text())) problemes.push(`console : ${m.text()}`), console.log("console", m.text()); });
  page.on("pageerror", (e) => { problemes.push(`exception : ${e.message}`); console.log("exception", e.message); });
  const cdp = await contexte.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { contexte, page };
}
const deborde = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
/** Attend la fin de l'apparition d'une fenêtre, sinon elle est prise à demi transparente. */
const photo = async (page, nom, entiere = true) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${CAPTURES}/${nom}.png`, fullPage: entiere });
};

// 1. Installation neuve
{
  const banc = await demarrer({ commeEnLigne: true, variables: { TACHES_PAR_MOTEUR: "10", INTERFACE: PAGE_LOCALE } });
  banc.repondreAvec(moteursFictifs(() => 1));
  const fermer = await servir(banc);
  const { page, contexte } = await ouvrir();
  const requetes = [];
  page.on("request", (r) => requetes.push(r));
  await page.goto(PAGE_LOCALE);
  await page.getByRole("heading", { name: "Connexion" }).waitFor();
  verifier(!requetes.some((r) => r.url().includes("/api/")), "sans session, la page de connexion n'appelle pas le serveur");
  const familles = await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family); });
  verifier(familles.length > 0 && familles.every((f) => f.includes("Google Sans Text")), "Google Sans Text est chargée");
  const autres = await page.evaluate(() => [...document.querySelectorAll("*")].filter((e) => !getComputedStyle(e).fontFamily.startsWith('"Google Sans Text"') && e.closest("body") && e !== document.body).length);
  verifier(autres === 0, "aucun élément n'emploie une autre police");
  await photo(page, "01-connexion");
  await page.getByRole("button", { name: "Mot de passe oublié" }).click();
  await page.getByRole("heading", { name: "Mot de passe oublié" }).waitFor();
  await photo(page, "01-oubli");
  await aller(page, "/installation");
  await page.getByLabel("Code d'installation").fill(CODE);
  await page.getByLabel("Votre nom").fill("Marie");
  await page.getByLabel("Adresse e-mail").fill("Marie@Agence.example");
  await page.getByLabel("Mot de passe", { exact: true }).fill(FUITE);
  await photo(page, "02-installation");
  await page.getByRole("button", { name: "Créer mon accès" }).click();
  await page.getByText("figure dans une fuite de données connue").waitFor();
  verifier(true, "un mot de passe déjà fuité est refusé");
  await page.getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
  await page.getByRole("button", { name: "Afficher le mot de passe" }).click();
  verifier((await page.getByLabel("Mot de passe", { exact: true }).getAttribute("type")) === "text", "le mot de passe peut être relu");
  await page.getByRole("button", { name: "Créer mon accès" }).click();
  await page.getByRole("heading", { name: "Vos codes de secours" }).waitFor();
  await photo(page, "02-codes");
  const code = await page.locator(".codes li").first().innerText();
  await page.getByRole("button", { name: "J'ai rangé mes codes" }).click();
  await page.getByText("Aucun projet pour l'instant").waitFor();
  await photo(page, "03-vide");
  const envois = requetes.filter((r) => r.method() === "POST").map((r) => `${r.url()} ${r.postData()} ${JSON.stringify(r.headers())}`).join("\n");
  verifier(!envois.includes(MOT_DE_PASSE) && !envois.includes(FUITE), "le mot de passe n'est envoyé à personne");
  verifier(requetes.every((r) => /^(http:\/\/localhost:878[78]\/|blob:|data:)/.test(r.url())), "aucun autre site n'est appelé");
  verifier((await contexte.cookies()).length === 0, "aucun cookie");
  const exportable = await page.evaluate(() => new Promise((rendre) => {
    indexedDB.open("untold").onsuccess = (e) => { e.target.result.transaction("session").objectStore("session").get("actuelle").onsuccess = (g) => {
      crypto.subtle.exportKey("jwk", g.target.result.cles.privateKey).then(() => rendre("recopiée"), (x) => rendre(x.name));
    }; };
  }));
  verifier(exportable === "InvalidAccessError", "la clé du navigateur ne peut pas être recopiée");
  await page.reload();
  await page.getByText("Aucun projet pour l'instant").waitFor();
  verifier(true, "la session survit à un rechargement");
  await page.getByRole("button", { name: "Ajouter un projet" }).first().click();
  await page.getByLabel("Nom de la marque").fill("Menuiserie Tessandrel");
  await page.getByLabel("Site").fill("https://www.tessandrel.example/");
  await page.getByLabel("Ville").fill("Dijon");
  await page.getByLabel("Ce que cherchent ses acheteurs").fill("la pose d'un escalier sur mesure");
  await page.getByRole("button", { name: "Proposer cinq questions" }).click();
  await page.getByLabel("Un nom par ligne").fill("Atelier Corvéon\nEscaliers Mirbelle");
  await photo(page, "04-nouveau");
  await page.getByRole("button", { name: "Créer la fiche" }).click();
  await page.getByText("questions prêtes").waitFor();
  // Les premiers pas suivent ce qui est fait.
  await aller(page, "/");
  const pas = page.locator(".premiers-pas li");
  await pas.first().waitFor();
  verifier((await pas.count()) === 6 && (await page.locator(".premiers-pas .faite").count()) === 2, "la prise en main coche les clés et le projet");
  await photo(page, "04-premiers-pas");
  await pas.getByRole("link", { name: "Lancer un relevé" }).click();
  await page.getByRole("button", { name: "Lancer un relevé" }).first().click();
  await page.getByText("réponses à demander").waitFor();
  await photo(page, "05-lancer", false);
  await page.getByRole("button", { name: "Lancer", exact: true }).click();
  await page.getByRole("heading", { name: "Relevé en cours" }).waitFor();
  await photo(page, "06-en-cours", false);
  for (let i = 0; i < 5; i++) await banc.passer();
  await page.getByRole("heading", { name: "Bilan par moteur" }).waitFor({ timeout: 15_000 });
  verifier((await page.locator(".bilan .nomme .total").innerText()).replace(/\s+/g, " ").includes("sur 15"), "l'aperçu se remplit tout seul à la fin du relevé");
  await page.getByRole("link", { name: "Query fan-outs" }).first().click();
  await page.locator(".question .traits").first().waitFor();
  verifier(await page.locator(".question .traits").count() === 15, "chaque question montre ses réponses, moteur par moteur");
  // Un deuxième site dans le même projet : la colonne se met à le déplier.
  verifier((await page.locator(".projets button").count()) === 0, "un projet d'un seul site n'a rien à déplier");
  await page.getByRole("link", { name: "Fiche", exact: true }).first().click();
  await page.getByRole("link", { name: "Ajouter un site à ce projet" }).click();
  await page.getByRole("heading", { name: "Ajouter un site" }).waitFor();
  await page.getByLabel("Nom de la marque").fill("Tessandrel Pro");
  await page.getByLabel("Site", { exact: true }).fill("tessandrel-pro.example");
  await page.getByLabel("Une question par ligne").fill("Quel atelier peut agencer dix bureaux à Dijon ?");
  await photo(page, "04-deuxieme-site");
  await page.getByRole("button", { name: "Créer la fiche" }).click();
  await page.getByText("question prête").waitFor();
  const projet = page.locator(".projets button", { hasText: "Menuiserie Tessandrel" });
  verifier((await projet.getAttribute("aria-expanded")) === "true" && (await page.locator(".sites-du-projet a").count()) === 2, "un projet de deux sites se déplie, sur le site ouvert");
  await projet.click();
  verifier((await page.locator(".sites-du-projet a").count()) === 0, "et se replie");
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.getByRole("heading", { name: "Connexion" }).waitFor();
  await page.getByLabel("Adresse e-mail").fill("marie@agence.example");
  await page.getByLabel("Mot de passe", { exact: true }).fill("ce n'est pas le bon");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.getByText("Adresse ou mot de passe incorrect.").waitFor();
  await photo(page, "07-refus");
  await page.getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.getByRole("heading", { name: "Projets" }).waitFor();
  verifier(true, "connexion avec l'adresse et le mot de passe");
  // Ajouter une clé d'accès, retirer le mot de passe, puis entrer avec la clé seule.
  await aller(page, "/compte");
  await page.getByRole("button", { name: "Ajouter cet appareil" }).click();
  await page.getByText("Reste sur un seul appareil").waitFor();
  await page.getByRole("button", { name: "Retirer" }).first().click();
  await page.getByText("Aucun : seules vos clés d'accès ouvrent ce compte").waitFor();
  await photo(page, "08-compte");
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.getByRole("button", { name: "Utiliser une clé d'accès" }).click();
  await page.getByRole("heading", { name: "Projets" }).waitFor();
  verifier(true, "connexion avec la clé d'accès seule");
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.getByRole("button", { name: "Mot de passe oublié" }).click();
  await page.getByLabel("Code de secours").fill(code);
  await page.getByRole("button", { name: "Utiliser ce code" }).click();
  await page.getByRole("heading", { name: "Nouveau mot de passe" }).waitFor();
  await photo(page, "09-recuperation");
  await page.getByLabel("Mot de passe", { exact: true }).fill("orange piston marée novembre");
  await page.getByRole("button", { name: "Enregistrer et entrer" }).click();
  await page.getByRole("heading", { name: "Projets" }).waitFor();
  verifier(true, "un code de secours mène au choix d'un nouveau mot de passe");
  // Une horloge en retard d'une heure est rattrapée sans que la personne le voie.
  await page.addInitScript(() => { const vrai = Date.now.bind(Date); Date.now = () => vrai() - 3_600_000; });
  await page.reload();
  await page.getByRole("heading", { name: "Projets" }).waitFor();
  verifier(true, "un appareil dont l'horloge retarde reste utilisable");
  // Glissée dans la page d'un autre site, l'application refuse de s'afficher.
  const piege = await contexte.newPage();
  const autreSite = createServer((_, r) => r.setHeader("content-type", "text/html").end(`<iframe src="${PAGE_LOCALE}" width="900" height="600"></iframe>`));
  await new Promise((pret) => autreSite.listen(8789, "127.0.0.1", pret));
  await piege.goto("http://localhost:8789/");
  await piege.frameLocator("iframe").getByText("ne s'affiche pas à l'intérieur d'un autre site").waitFor();
  verifier(true, "l'application refuse d'être encadrée par un autre site");
  autreSite.close();
  await piege.goto(`${PAGE_LOCALE}une/adresse/fausse`);
  await piege.getByRole("heading", { name: "Page introuvable" }).waitFor();
  await photo(piege, "10-404");
  await piege.getByRole("link", { name: "Ouvrir l'application" }).click();
  await piege.getByRole("heading", { name: "Projets" }).waitFor();
  verifier(true, "la page 404 ramène à l'application");
  await contexte.close();
  await fermer();
}

// 2. Neuf semaines de données
{
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10", INTERFACE: PAGE_LOCALE } });
  const { admin, clients } = await semer(banc);
  const fermer = await servir(banc);
  const inviter = async (role, clientId = null) => admin.inviter(role === "client" ? "Hélène" : "Marie", role, clientId);
  const id = clients["Menuiserie Tessandrel"];
  let personnes = 0;
  const entrer = async (jeton, options) => {
    const o = await ouvrir(options);
    await o.page.goto(vers(`/invitation/${jeton}`));
    await o.page.getByLabel("Adresse e-mail").fill(`personne${++personnes}@agence.example`);
    await o.page.getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
    if (personnes === 1) { verifier(!o.page.url().includes(jeton), "le jeton d'invitation disparaît de la barre d'adresse"); await photo(o.page, "11-invitation"); }
    await o.page.getByRole("button", { name: "Créer mon accès" }).click();
    await o.page.getByRole("button", { name: "J'ai rangé mes codes" }).click();
    await o.page.locator("#contenu h1").waitFor();
    return o;
  };
  const onglet = (page) => `/clients/${id}/${page}`;
  const pages = { clients: "/", apercu: `/clients/${id}`, recherches: onglet("questions"), sources: onglet("sources"), concurrents: onglet("concurrents"), performance: onglet("performance"), terrain: onglet("terrain"), trophees: onglet("trophees"), missions: onglet("missions"), plan: onglet("plan"), sentiment: onglet("sentiment"), verbatims: onglet("verbatims"), ecart: onglet("ecart"), robots: onglet("robots"), fiche: onglet("fiche"), nouveau: "/nouveau", depenses: "/depenses", equipe: "/equipe", reglages: "/reglages", journal: "/journal", compte: "/compte", legal: "/confidentialite", introuvable: "/nulle-part" };
  const { questions } = (await admin.lire(`/api/clients/${id}`)).corps;
  pages.question = `/clients/${id}/questions/${questions.find((q) => q.texte.includes("suspendu")).id}`;

  for (const [nom, options] of Object.entries({
    bureau: {}, mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    sombre: { colorScheme: "dark" }, "mobile-sombre": { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" },
  })) {
    const { page, contexte } = await entrer(await inviter("admin"), options);
    for (const [ecran, chemin] of Object.entries(pages)) {
      await aller(page, chemin);
      await page.locator("h1").waitFor();
      await page.waitForFunction(() => !document.querySelector(".squelette"));
      await page.waitForTimeout(120);
      verifier(!(await deborde(page)), `${nom}, ${ecran} : aucun défilement horizontal`);
      await photo(page, `${nom}-${ecran}`);
    }
    if (nom === "bureau") {
      // Google : la personne part donner son accord et revient avec un code, qui quitte la barre d'adresse.
      await page.route("https://accounts.google.com/**", (route) => {
        const demande = new URL(route.request().url()).searchParams;
        return route.fulfill({ status: 302, headers: { location: `${demande.get("redirect_uri")}?state=${encodeURIComponent(demande.get("state"))}&code=code-fictif&scope=x` } });
      });
      await aller(page, "/reglages");
      await page.getByRole("button", { name: "Délier Google" }).click();
      await photo(page, "google-delier", false);
      await page.getByRole("button", { name: "Délier", exact: true }).click();
      await page.getByText("Les secrets sont enregistrés").waitFor();
      await aller(page, onglet("performance"));
      await photo(page, "google-a-relier");
      await aller(page, "/reglages");
      await page.getByRole("button", { name: "Relier Google" }).click();
      await page.getByText("Relié par").waitFor();
      verifier(!page.url().includes("code="), "le code de Google quitte la barre d'adresse");
      await aller(page, onglet("performance"));
      await page.getByLabel("Propriété Analytics").waitFor();
      verifier((await page.getByLabel("Propriété Search Console").inputValue()) === "sc-domain:tessandrel.example", "la propriété du site est proposée d'elle-même");
      await photo(page, "google-proprietes");
      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await page.getByRole("heading", { name: "Pages reprises par les IA" }).waitFor();
      await page.getByRole("button", { name: "12 semaines" }).click();
      await page.waitForFunction(() => document.querySelectorAll(".chronologie")[0]?.querySelectorAll(".barres-dates > span").length === 12);
      await page.locator(".barres-dates").first().focus();
      await page.keyboard.press("ArrowLeft");
      await photo(page, "performance-12-semaines");
      for (const filtre of ["Citées sans visite", "Hors de vos questions"]) {
        await page.getByRole("button", { name: filtre }).click();
        verifier((await page.locator(".sources-liste tbody tr").count()) > 0, `le filtre "${filtre}" trouve des pages`);
      }
      for (const { client, gsc, ga4 } of PROPRIETES) await admin.poster(`/api/clients/${clients[client.nom]}/google`, { gsc, ga4 });
      // Action sensible après dix minutes : la clé est redemandée, puis l'action passe.
      await banc.db.prepare("UPDATE sessions SET confirmee_le = 0").run();
      await aller(page, `/reglages`);
      await page.getByLabel("Plafond général").fill("75");
      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await page.getByRole("heading", { name: "Confirmez votre identité" }).waitFor();
      await photo(page, "12-confirmation", false);
      await page.getByRole("dialog").getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
      await page.getByRole("button", { name: "Confirmer" }).click();
      await page.getByText("Réglages enregistrés").waitFor();
      verifier((await admin.lire("/api/reglages")).corps.plafond === 75, "confirmation d'identité puis enregistrement");
      await banc.db.prepare("UPDATE sessions SET confirmee_le = ?1").bind(Date.now()).run();
      // Ajouter un appareil redemande d'abord le mot de passe, puis va jusqu'à l'inscription. Une seconde fois, l'appareil est déjà connu.
      await banc.db.prepare("UPDATE sessions SET confirmee_le = 0").run();
      await aller(page, `/compte`);
      await page.getByRole("button", { name: "Ajouter cet appareil" }).click();
      await page.getByRole("dialog").getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
      await page.getByRole("button", { name: "Confirmer" }).click();
      await page.getByText("Clé d'accès ajoutée").waitFor();
      await page.getByRole("button", { name: "Ajouter cet appareil" }).click();
      await page.getByText("Cet appareil a déjà une clé d'accès pour ce compte.").waitFor();
      verifier(true, "ajout d'un appareil : confirmation, inscription, puis refus d'un doublon");
      await banc.db.prepare("UPDATE sessions SET confirmee_le = ?1").bind(Date.now()).run();
      // Un autre modèle vide ses tarifs, et un champ vide replié s'ouvre au lieu de bloquer en silence.
      await aller(page, `/reglages`);
      await page.getByLabel("Modèle").first().selectOption("autre");
      await page.getByLabel("Nom exact du modèle").fill("gpt-essai");
      verifier((await page.getByLabel("Jetons lus").first().inputValue()) === "", "un autre modèle demande ses propres tarifs");
      await page.locator("details.tarifs").first().evaluate((d) => { d.open = false; });
      await page.getByRole("button", { name: "Enregistrer ChatGPT" }).click();
      verifier(await page.locator("details.tarifs").first().evaluate((d) => d.open), "le volet des tarifs s'ouvre sur le champ à remplir");
      await aller(page, `/clients/${id}/fiche`);
      await page.getByRole("button", { name: "Créer un lien" }).click();
      const lien = await page.locator(".secret code").innerText();
      const visiteur = await ouvrir();
      await visiteur.page.goto(lien);
      await visiteur.page.getByRole("heading", { name: "Pointage" }).waitFor();
      verifier(visiteur.page.url() === vers("/rapport"), "le jeton du rapport disparaît de la barre d'adresse");
      const stockage = await visiteur.page.evaluate(async () => (await indexedDB.databases()).length + localStorage.length);
      verifier(stockage === 0, "le lecteur d'un rapport ne garde rien dans son navigateur");
      await photo(visiteur.page, "rapport");
      await visiteur.contexte.close();
      await aller(page, `/clients/${id}`);
      const [fichier] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter" }).click()]);
      verifier(fichier.suggestedFilename() === "untold-menuiserie-tessandrel.csv", "export CSV téléchargé");
      await fichier.saveAs(`${CAPTURES}/export.csv`);
      // La légende suit le relevé visé, puis revient au dernier. Toucher un nom isole sa ligne.
      const legende = page.locator(".courbe .noms").first();
      const auRepos = await legende.innerText();
      await page.locator(".courbe .dessin > svg").first().hover({ position: { x: nom === "bureau" ? 300 : 160, y: 120 } });
      await page.locator(".viseur").waitFor({ state: "attached" });
      verifier((await legende.innerText()) !== auRepos, "la légende donne les chiffres du relevé visé");
      await page.locator(".courbe").first().screenshot({ path: `${CAPTURES}/courbe-survol.png` });
      await page.mouse.move(0, 0);
      await page.locator(".viseur").waitFor({ state: "detached" });
      verifier((await legende.innerText()) === auRepos, "puis revient au dernier relevé");
      const isolees = page.locator(".courbe").first().locator(".dessin path.ligne.estompee");
      await legende.locator("button.cliente").click();
      await page.mouse.move(0, 0);
      verifier((await isolees.count()) === (await legende.locator("button").count()) - 1, "un nom touché isole sa ligne");
      await legende.locator("button.cliente").click();
      await page.mouse.move(0, 0);
      verifier((await isolees.count()) === 0, "touché de nouveau, il rend les autres");
    }
    if (nom === "bureau") {
      // Le filtre : marques suivies d'un côté, marques nommées par les moteurs de l'autre.
      await aller(page, onglet("concurrents"));
      const ligne = (marque) => page.locator(".depouillement tbody tr", { hasText: marque });
      const voix = async () => parseInt(await page.locator(".voix strong").innerText());
      const rang = async () => parseFloat((await ligne("Menuiserie Tessandrel").locator(".rang").innerText()).replace(",", "."));
      const avant = { voix: await voix(), rang: await rang() };
      await page.getByRole("button", { name: "Voir les concurrents GEO" }).click();
      verifier((await page.getByRole("button", { name: "Concurrents GEO", exact: true }).getAttribute("aria-pressed")) === "true", "le lien sous la liste bascule le filtre");
      verifier((await voix()) < avant.voix && (await rang()) > avant.rang, "part de voix et rang tiennent compte de toutes les marques nommées");
      verifier((await ligne("Escaldre").getAttribute("class")) === "autre" && (await ligne("Atelier Corvéon").getAttribute("class")) === null, "une marque hors de la fiche se distingue des marques suivies");
      const couleur = (cible, propriete) => cible.evaluate((e, nom) => getComputedStyle(e)[nom], propriete);
      const traits = (marque) => couleur(ligne(marque).locator(".suite .oui"), "fill");
      const courbe = (classe) => couleur(page.locator(".courbe").first().locator(`path.${classe}`).last(), "stroke");
      const [vert, fonce, clair] = [await traits("Menuiserie Tessandrel"), await traits("Escaliers Mirbelle"), await traits("Escaldre")];
      verifier(vert === (await courbe("cliente")) && fonce === (await traits("Atelier Corvéon")) && new Set([vert, fonce, clair]).size === 3, "dans le classement, seul le client est en couleur, la même que sur la courbe");
      verifier(new Set([await courbe("cliente"), await courbe("teinte-1"), await courbe("teinte-2"), await courbe("teinte-3")]).size === 4, "sur la courbe, chaque marque a la sienne");
      const annonce = await ligne("Atelier Corvéon").locator(".suite svg").getAttribute("aria-label");
      const dessines = await ligne("Atelier Corvéon").locator(".suite .oui").evaluate((e) => (e.getAttribute("d").match(/M/g) ?? []).length);
      verifier(annonce.includes(`${dessines}\u00A0réponses`), "une réponse vaut un trait, dans le classement aussi");
      await photo(page, "16-geo");
      await page.getByRole("button", { name: "Écarter Escaldre" }).click();
      await page.getByText("Escaldre ne compte plus dans les concurrents GEO.").waitFor();
      await page.getByText("noms écartés").click();
      await photo(page, "17-geo-ecarte");
      await page.getByRole("button", { name: "Remettre Escaldre" }).click();
      await ligne("Escaldre").waitFor();
      await page.getByRole("button", { name: "Suivre Escaldre" }).click();
      await page.getByText("Escaldre rejoint les marques suivies.").waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll(".depouillement tbody tr")].some((l) => l.textContent.includes("Escaldre") && !l.classList.contains("autre")));
      await laisserTrier(banc);
      await aller(page, onglet("concurrents"));
      await ligne("Escaldre").waitFor();
      verifier(/ 36\s/.test(await ligne("Escaldre").locator(".suite svg").getAttribute("aria-label")), "une marque suivie depuis la liste garde son compte après relecture");
      await admin.envoyer("DELETE", `/api/clients/${id}/marques/${(await admin.lire(`/api/clients/${id}`)).corps.marques.find((m) => m.nom === "Escaldre").id}`);
      await laisserTrier(banc);
      await aller(page, onglet("concurrents"));
      await page.getByText("Les moteurs nomment aussi Escaldre").waitFor();
      verifier(true, "retirée de la fiche, elle redevient un concurrent GEO");
      await aller(page, pages.question);
      await page.locator(".concurrent.geo").first().waitFor();
      verifier(true, "les réponses soulignent les concurrents GEO en pointillé");
      // Les filtres suivent d'un onglet à l'autre, et chaque onglet répond aux siens.
      const versOnglet = async (nom) => { await page.locator(".onglets-site").getByRole("link", { name: nom, exact: true }).click(); await page.waitForFunction(() => !document.querySelector(".squelette, .relecture")); };
      const versVue = async (nom) => { await page.locator(".vues").getByRole("link", { name: nom, exact: true }).click(); await page.waitForFunction(() => !document.querySelector(".squelette, .relecture")); };
      await aller(page, `/clients/${id}`);
      verifier((await page.locator(".bilan .nomme .total").innerText()).replace(/\s+/g, " ") === "40 % 29 sur 72", "le total se lit en tête du bilan");
      const nombreDeLignes = (chemin) => (chemin.match(/C/g) ?? []).length;
      const trace = await page.locator(".courbe").first().locator("path.cliente").last().getAttribute("d");
      verifier(nombreDeLignes(trace) >= 8 && !trace.includes("L"), `la courbe du client est lissée d'un relevé à l'autre (${nombreDeLignes(trace)} arcs)`);
      const fournisseur = (nom) => page.getByRole("group", { name: "Fournisseurs de réponses" }).getByRole("button", { name: nom, exact: true });
      const pret = () => page.waitForFunction(() => !document.querySelector(".squelette, .relecture"));
      const total = async () => (await page.locator(".bilan .nomme .total").innerText()).replace(/\s+/g, " ");
      // Des dates choisies, une comparaison, puis deux fournisseurs sur trois.
      await page.getByLabel("Période", { exact: true }).selectOption({ label: "Relevés choisis" });
      await page.getByLabel("Premier relevé", { exact: true }).selectOption({ index: 1 });
      await pret();
      verifier((await total()).includes("sur 144"), "deux relevés choisis réunissent leurs réponses");
      await page.getByLabel("Comparaison", { exact: true }).selectOption({ label: "Comparé aux relevés" });
      await page.getByLabel("Premier relevé comparé").selectOption({ index: 4 });
      await page.getByRole("heading", { name: "Comparaison choisie" }).waitFor();
      await pret();
      await photo(page, "18-comparaison");
      await page.getByLabel("Comparaison", { exact: true }).selectOption({ label: "Comparé à la période d'avant" });
      await page.getByLabel("Période", { exact: true }).selectOption("dernier");
      await fournisseur("ChatGPT").click();
      await fournisseur("Claude").click();
      await page.waitForFunction(() => document.querySelector(".bilan .nomme .total")?.textContent.replace(/\s/g, " ").includes("sur 48"));
      verifier((await page.locator(".bilan thead svg").count()) === 2, "deux fournisseurs se choisissent ensemble, avec leur logo");
      await fournisseur("Tous").click();
      await pret();
      verifier((await page.locator(".camembert").count()) === 1 && (await page.locator(".histogramme .groupes > li").count()) === 3, "les parts de voix du dernier relevé, et un groupe de barres par catégorie");
      await page.getByLabel("Catégorie", { exact: true }).selectOption({ label: "Fenêtres" });
      await page.waitForFunction(() => document.querySelector(".bilan .nomme .total")?.textContent.replace(/\s/g, " ").includes("sur 18"));
      await versOnglet("Query fan-outs");
      verifier((await page.locator(".questions .question").count()) === 2, "la catégorie choisie dans l'aperçu filtre aussi les questions");
      await page.getByLabel("Catégorie", { exact: true }).selectOption({ label: "Toutes les catégories" });
      await page.waitForFunction(() => document.querySelectorAll(".questions .question").length === 8);
      await page.getByRole("button", { name: /Je cherche un menuisier/ }).click();
      await page.locator(".par-ia h3").nth(2).waitFor();
      verifier((await page.locator(".par-ia h3").allInnerTexts()).join() === "ChatGPT,Gemini,Claude", "une question dépliée montre la réponse de chaque IA");
      await photo(page, "18-question-depliee");
      await page.getByRole("button", { name: "Par recherche" }).click();
      const toutes = parseInt(await page.locator(".bloc h2").last().innerText());
      await page.locator(".mots button", { hasText: "avis" }).click();
      const avec = parseInt(await page.locator(".bloc h2").last().innerText());
      verifier(avec > 0 && avec < toutes, "un mot ajouté par les moteurs filtre les recherches");
      const titre = (await page.locator(".bloc h2").last().innerText()).replace(/\s+/g, " ");
      const fois = (await page.locator('.mots [aria-pressed="true"] span').innerText()).trim();
      verifier(titre.includes(`lancées ${fois} fois`), `le nombre d'un mot est celui de sa liste (${titre})`);
      await photo(page, "19-recherches");
      await page.locator(".mots button", { hasText: "fabricant" }).click();
      await page.getByLabel("Catégorie", { exact: true }).selectOption({ label: "Agencement" });
      await page.waitForFunction(() => !document.querySelector(".squelette, .relecture"));
      verifier(!(await page.locator("main").innerText()).includes("undefined"), "un mot disparu avec le filtre ne retient plus rien");
      await page.getByLabel("Catégorie", { exact: true }).selectOption({ label: "Escaliers" });
      await fournisseur("Claude").click();
      await versOnglet("Aperçu");
      await page.getByRole("button", { name: "Voir ces questions" }).click();
      await page.locator(".questions .question").first().waitFor();
      verifier((await page.getByLabel("Présence de Menuiserie Tessandrel").inputValue()) === "jamais", "l'aperçu ouvre les questions où le client manque, même après l'autre vue");
      await page.locator(".questions th button").first().click();
      await page.getByRole("link", { name: "Voir l'historique et les sources de cette question" }).click();
      await page.locator(".bloc-reponse").first().waitFor();
      verifier((await page.locator(".bloc-reponse").count()) >= 3, "la page d'une question montre les réponses de chaque moteur");
      await versOnglet("Aperçu");
      await page.getByLabel("Catégorie", { exact: true }).selectOption({ label: "Toutes les catégories" });
      await fournisseur("Tous").click();
      await versOnglet("Sources");
      const sites = await page.locator(".sources-liste tbody tr").count();
      await page.locator(".parts button", { hasText: "Concurrents suivis" }).click();
      const concurrents = await page.locator(".sources-liste tbody tr").count();
      verifier(concurrents > 0 && concurrents < sites, "un genre de site filtre le classement");
      await page.getByRole("button", { name: "Pages", exact: true }).click();
      await page.getByRole("columnheader", { name: "Page", exact: true }).waitFor();
      await photo(page, "20-pages");
      await page.locator(".parts button", { hasText: "Concurrents suivis" }).click();
      const toutesPages = await page.locator(".sources-liste tbody tr").count();
      await page.locator(".parts button", { hasText: "Discussion" }).click();
      const discussions = await page.locator(".sources-liste tbody tr").count();
      verifier(discussions > 0 && discussions < toutesPages, "un format de page filtre les pages citées");
      await page.getByRole("button", { name: "Sites tiers", exact: true }).click();
      await page.getByRole("columnheader", { name: "Marque nommée" }).waitFor();
      verifier(!(await page.locator(".sources-liste").innerText()).includes("tessandrel.example"), "les sites tiers laissent de côté celui du client");
      await photo(page, "20-sites-tiers");
      await versOnglet("Query fan-outs");
      await versVue("Verbatims");
      await page.getByLabel("Rechercher dans les phrases").fill("frene");
      verifier((await page.locator(".verbatims mark").count()) > 0, "les verbatims se cherchent sans accent");
      await versOnglet("Sources");
      await versVue("Accès des IA");
      await page.getByText("Règle à son nom").first().waitFor();
      await page.getByRole("button", { name: "Vérifier tessandrel.example" }).click();
      await page.waitForFunction(() => !document.querySelector("[aria-busy='true']"));
      verifier((await page.locator(".bloque").count()) === 2, "les robots bloqués par robots.txt se voient");
      // Le terrain : une case par question et par moteur, puis la mission qu'on en tire.
      await versOnglet("Terrain");
      const compte = async () => { const [faites, sur] = (await page.locator(".tableau-de-marque .grand-compte").innerText()).match(/\d+/g).map(Number); return { faites, sur }; };
      const { faites, sur } = await compte();
      verifier(sur === 24 && (await page.locator(".tuile").count()) === 24, "une case par question et par moteur");
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === "finished"));
      verifier((await page.locator(".tuile > .face:is(.tenue, .a_defendre)").count()) === faites && faites > 0, `le compte est celui des cases vertes (${faites} sur ${sur})`);
      verifier((await page.locator(".colonnes li").count()) === 9 && (await page.locator(".colonnes li").last().innerText()).startsWith(String(faites)), "l'histoire du terrain finit sur le même compte");
      await photo(page, "21-terrain");
      await page.getByRole("button", { name: "Revoir" }).click();
      verifier((await page.locator(".tuile.tourne").count()) > 0, "le dernier relevé se rejoue à la demande");
      await page.reload();
      await page.locator(".tuile").first().waitFor();
      verifier((await page.locator(".tuile.tourne").count()) === 0, "un relevé déjà vu ne se rejoue pas tout seul");
      await page.getByLabel("Face à").selectOption({ label: "Face à Atelier Corvéon" });
      const visees = await page.locator(".tuile.visee").count();
      verifier(visees > 0 && visees < 24, `face à un concurrent, seules ses cases ressortent (${visees})`);
      await page.getByLabel("Face à").selectOption({ label: "Face à tous" });
      await page.locator(".tuile", { has: page.locator(":scope > .face:is(.adverse, .disputee, .libre)") }).first().click();
      await photo(page, "22-case", false);
      await page.getByRole("button", { name: "En faire une mission" }).click();
      await page.getByRole("heading", { name: "Reprendre une question" }).waitFor();
      await page.getByLabel("Note").fill("Page réécrite avec les prix");
      await photo(page, "23-mission", false);
      await page.getByRole("button", { name: "Prendre la mission" }).click();
      const mission = page.locator(".mission", { hasText: "Page réécrite avec les prix" });
      await mission.getByRole("button", { name: "C'est en ligne" }).click();
      await mission.getByText("donnera la première mesure").waitFor();
      verifier(true, "une case devient une mission, puis attend sa mesure");
      await photo(page, "24-missions");
      // Le plan : une action se suit, passe à "faite", et se retrouve sur la courbe.
      await versOnglet("Plan d'actions");
      const actions = page.locator(".plan button");
      await actions.filter({ hasText: "Répondre aux critiques sur les prix" }).click();
      const tache = page.getByRole("dialog");
      await tache.getByLabel("Lire les phrases concernées dans Sentiment").check();
      verifier((await tache.getByLabel("Statut").inputValue()) === "en_cours", "cocher une étape met l'action en cours");
      await tache.getByLabel("Responsable").selectOption({ label: "Noé" });
      await tache.getByLabel("Échéance").fill(new Date(Date.now() + 12 * 86_400_000).toISOString().slice(0, 10));
      await photo(page, "25-action", false);
      await tache.getByRole("button", { name: "Enregistrer" }).click();
      await page.getByText("Action enregistrée").waitFor();
      verifier(/Noé, pour le .*1 étape sur 5/.test((await actions.filter({ hasText: "Répondre aux critiques sur les prix" }).innerText()).replace(/\s+/g, " ")), "l'action garde sa personne, sa date et ses étapes");
      await actions.filter({ hasText: "Être nommé plus souvent par Gemini" }).click();
      await tache.getByRole("button", { name: /pistes dans Missions/ }).click();
      await page.getByRole("heading", { name: "À prendre" }).waitFor();
      verifier((await page.locator(".choix [aria-pressed=true]").innerText()) === "Questions", "une action ouvre les missions sur le bon genre de piste");
      await versOnglet("Aperçu");
      await page.locator(".action-posee").first().waitFor();
      verifier((await page.locator(".courbe").first().locator(".action-posee").count()) === 3 && (await page.locator(".actions-posees").innerText()).includes("Déclarer le plan du site"), "les actions terminées se posent sur la courbe à leur date");
      await page.locator(".courbe").first().screenshot({ path: `${CAPTURES}/courbe-actions.png` });
      // Le sentiment : un thème filtre les phrases, un rapprochement faux s'écarte.
      await versOnglet("Sentiment");
      const reproches = page.locator(".verbatims li");
      const avantTheme = await reproches.count();
      await page.locator(".themes").getByRole("button", { name: "Prix", exact: true }).click();
      verifier((await reproches.count()) < avantTheme && (await reproches.first().innerText()).includes("devis souvent plus élevés"), "un thème ne garde que ses phrases");
      await page.getByRole("button", { name: "Écarter ce rapprochement" }).click();
      await page.getByText("1 rapprochement écarté").waitFor();
      verifier((await page.locator(".desaccords li").count()) === 0, "un rapprochement écarté quitte la liste");
      await versOnglet("Terrain");
      await page.getByRole("button", { name: /(Fixer un|Changer l')objectif/ }).click();
      await page.getByLabel("Cases à tenir").selectOption(String(faites + 2));
      await page.getByRole("button", { name: "Fixer l'objectif" }).click();
      await page.getByText("Objectif fixé").waitFor();
      verifier((await page.locator(".objectif").innerText()).startsWith(String(faites + 2)), "un objectif se fixe et s'affiche");
      await versVue("Trophées");
      verifier((await page.locator(".trophees li").count()) > 0 && (await page.locator(".trophees blockquote mark").count()) > 0, "chaque trophée garde la phrase qui l'a gagné");
      // Revenir d'une question ramène à la même hauteur de page.
      await versOnglet("Aperçu");
      await page.locator(".mouvements a").first().waitFor();
      await page.evaluate(() => scrollTo(0, 300));
      await page.waitForTimeout(400);
      await page.locator(".mouvements a").first().click();
      await page.locator(".bloc-reponse").first().waitFor();
      await page.getByRole("link", { name: "Retour à l'aperçu" }).click();
      await page.waitForFunction(() => Math.abs(scrollY - 300) < 3);
      verifier(true, "revenir d'une question rend l'aperçu à la même hauteur");
      await aller(page, "/equipe");
      await page.locator("li", { hasText: "Noé" }).getByRole("button", { name: "Gérer" }).click();
      await photo(page, "13-gerer", false);
      await page.getByRole("button", { name: "Créer un lien" }).click();
      const lien = await page.locator(".secret code").innerText();
      const { page: autre, contexte: chezNoe } = await ouvrir();
      await autre.goto(lien);
      await autre.getByRole("heading", { name: "Nouveau mot de passe" }).waitFor();
      await photo(autre, "14-nouveau-mot-de-passe");
      await autre.getByLabel("Mot de passe", { exact: true }).fill("cascade bureau trèfle samedi");
      await autre.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await autre.getByRole("heading", { name: "Vos codes de secours" }).waitFor();
      await photo(autre, "15-codes-neufs");
      await autre.getByRole("button", { name: "J'ai rangé mes codes" }).click();
      await autre.getByRole("heading", { name: "Projets" }).waitFor();
      verifier(true, "un lien rend l'accès quand le mot de passe est oublié, avec de nouveaux codes de secours");
      await chezNoe.close();
    }
    if (nom.startsWith("mobile")) {
      await aller(page, onglet("concurrents"));
      await page.getByRole("button", { name: "Concurrents GEO", exact: true }).click();
      await page.getByText(/dont \d+ hors de la fiche/).waitFor();
      verifier(!(await deborde(page)), `${nom}, filtre : aucun défilement horizontal`);
      await photo(page, `${nom}-geo`);
    }
    if (nom === "mobile") {
      await aller(page, "/");
      await page.getByRole("button", { name: "Ouvrir le menu" }).click();
      await photo(page, "mobile-menu", false);
      await page.keyboard.press("Escape");
      verifier((await page.getByRole("button", { name: "Ouvrir le menu" }).getAttribute("aria-expanded")) === "false", "la touche Échap referme le menu");
      for (const periode of ["dernier", "90"]) {
        await aller(page, onglet("questions"));
        await page.getByLabel("Période", { exact: true }).selectOption(periode);
        await page.waitForFunction(() => !document.querySelector(".squelette, .relecture"));
        verifier(await page.evaluate(() => [...document.querySelectorAll(".pointage td svg.traits")].every((s) => s.getBoundingClientRect().right <= s.closest("td").getBoundingClientRect().right + 2)), `mobile, ${periode} : les traits d'un moteur ne débordent pas sur le suivant`);
      }
    }
    await contexte.close();
  }
  {
    const { page, contexte } = await entrer(await inviter("membre"), {});
    await aller(page, `/clients/${id}/fiche`);
    verifier(await page.getByLabel("Plafond pour ce site").isDisabled(), "un membre ne peut pas changer le budget");
    await page.getByRole("button", { name: "Enregistrer le rythme" }).click();
    await page.getByText("Rythme enregistré").waitFor();
    verifier(true, "un membre enregistre le rythme");
    await contexte.close();
  }
  // Un relevé arrêté presque aussitôt ne chasse pas le précédent de l'écran.
  {
    const { id: court } = (await admin.poster(`/api/clients/${id}/releves`)).corps;
    await banc.passer();
    await admin.envoyer("DELETE", `/api/clients/${id}/releves/${court}`);
    const { page, contexte } = await entrer(await inviter("admin"), {});
    await aller(page, `/clients/${id}`);
    await page.getByText("le tableau montre encore le relevé précédent").waitFor();
    verifier((await page.locator(".totaux .nomme .total").innerText()).replace(/\s+/g, " ").includes("sur 72"), "un relevé presque vide laisse le précédent à l'écran");
    await photo(page, "releve-ecarte", false);
    await contexte.close();
  }
  // Un relevé coupé par le plafond et un relevé programmé qui n'a pas pu partir se voient sans ouvrir le journal.
  await admin.envoyer("PATCH", `/api/clients/${id}`, { plafond: 0 });
  await banc.passer((await admin.lire(`/api/clients/${id}`)).corps.prochain);
  {
    const { page, contexte } = await entrer(await inviter("admin"), {});
    await page.getByText("Plafond atteint").waitFor();
    await photo(page, "alerte-clients");
    await aller(page, `/clients/${id}`);
    await page.getByText("n'est pas parti : le plafond de dépense était atteint").waitFor();
    verifier(true, "un relevé empêché s'affiche");
    await photo(page, "alerte-pointage", false);
    await contexte.close();
  }
  const { page, contexte } = await entrer(await inviter("client", id), {});
  verifier((await page.getByText("n'est pas parti").count()) === 0, "un compte client ne voit pas la raison d'un relevé empêché");
  verifier(page.url().endsWith(`/clients/${id}`), "un compte client arrive sur son suivi");
  verifier((await page.getByRole("link", { name: "Fiche", exact: true }).count()) === 0, "un compte client ne voit pas la fiche");
  verifier((await page.getByText(/GEO|hors de la fiche|Escaldre/).count()) === 0, "un compte client ne voit ni le filtre ni les marques non déclarées");
  verifier((await page.getByRole("link", { name: "Missions", exact: true }).count()) === 0 && (await page.locator(".projets").count()) === 0, "un compte client ne voit ni les missions ni une liste d'un seul site");
  verifier((await page.getByRole("link", { name: /^(Plan d'actions|Sentiment)$/ }).count()) === 0 && (await page.locator(".action-posee").count()) === 0, "un compte client ne voit ni le plan, ni le sentiment, ni les actions sur la courbe");
  verifier((await page.getByLabel("Période", { exact: true }).inputValue()) === "30", "un compte client ouvre sur trente jours");
  for (const nom of ["terrain", "trophees", "recherches", "concurrents", "sources", "verbatims", "robots", "performance"]) {
    await aller(page, pages[nom]);
    await page.locator("h1").waitFor();
    await page.waitForFunction(() => !document.querySelector(".squelette"));
    verifier((await page.locator("[role=alert]").count()) === 0 && (await page.getByText(/GEO|Escaldre/).count()) === 0, `un compte client ouvre l'onglet ${nom}, sans rien de réservé`);
  }
  await aller(page, pages.terrain);
  await page.locator(".tuile").first().click();
  await page.getByRole("dialog").getByRole("link", { name: "Lire les réponses" }).waitFor();
  verifier((await page.getByRole("dialog").getByText(/mission/).count()) === 0 && (await page.locator(".objectif").count()) === 1 && (await page.locator(".objectif button").count()) === 0, "un compte client lit une case et l'objectif, sans missions ni moyen de le changer");
  await photo(page, "client");
  await admin.envoyer("PATCH", `/api/clients/${id}`, { jeuClient: false });
  await aller(page, `/clients/${id}`);
  await page.locator(".bilan").waitFor();
  verifier((await page.getByRole("link", { name: "Terrain", exact: true }).count()) === 0 && (await page.locator(".etat-du-terrain").count()) === 0, "le terrain disparaît de l'espace client quand la fiche le masque");
  await contexte.close();
  await fermer();
}

await navigateur.close();
console.log(problemes.length ? `\n${problemes.length} problème(s) :\n${problemes.join("\n")}` : "\nAucun problème.");
process.exit(problemes.length ? 1 : 0);
