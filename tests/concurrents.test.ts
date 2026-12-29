// Concurrents GEO : les marques que les moteurs nomment sans que personne ne les ait déclarées.
// Les réponses ci-dessous reprennent la mise en forme des trois moteurs, avec des entreprises inventées.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { trouver, type Marque } from "../src/commun/detection.ts";
import { cleNom, estService, motsPropres, reperer, type NomConnu } from "../src/commun/reperage.ts";
import type { DetailQuestion, LigneExport, Pointage, VueGeo } from "../src/commun/types.ts";
import { readFileSync } from "node:fs";
import { CleLogicielle, demarrer, instructions, trois, Visiteur, type Banc } from "./outils.ts";

const marque = (nom: string, i: number): Marque => ({ id: `m${i}`, nom, variantes: [], domaines: [], estClient: i === 0, casse: false });
const connu = (nom: string, ecarte = false): NomConnu => ({ cle: cleNom(nom), nom, ecarte });
type Options = { suivies?: string[]; connus?: NomConnu[]; lieux?: string[] };
const vus = (texte: string, { suivies = [], connus = [], lieux = [] }: Options = {}) => reperer(texte, trouver(texte, suivies.map(marque)), connus, lieux);
const noms = (texte: string, options?: Options): string[] => vus(texte, options).map((v) => v.n);

describe("Lecture des noms dans une réponse", () => {
  it("ChatGPT : titres numérotés avec pictogrammes, tableau et flèches", () => {
    const texte = `Pour un **escalier sur mesure à Dijon**, voici les entreprises que je regarderais en priorité :

### 🥇 1. Menuiserie Tessandrel
**Pourquoi je la recommande :**
- Fabrication et pose d'escaliers sur mesure
- Très bons avis (4,9/5 sur Google)
- Devis gratuit

### 🥈 2. Charpentes Dourlhac
- **Spécialité** : escaliers bois et métal
- **Zone** : Dijon, Beaune et Quetigny
- **Point fort** : délais courts

### 🥉 3. Les Ateliers du Suzon (Talant)
- **Adresse** : 12 rue Monge, Dijon
- **Téléphone** : 03 80 00 00 00

### Mon avis
- **Budget serré** → Charpentes Dourlhac
- **Projet haut de gamme** → Menuiserie Tessandrel

| Entreprise | Spécialité | Zone |
|---|---|---|
| **Menuiserie Tessandrel** | Escaliers chêne | Dijon |
| Boiseries Vermandel | Rénovation | Côte-d'Or |

👉 Si tu me donnes ton budget et le type d'escalier (droit, quart tournant, suspendu), je peux affiner.`;
    assert.deepEqual(noms(texte, { suivies: ["Menuiserie Tessandrel"], lieux: ["Dijon"] }), ["Charpentes Dourlhac", "Les Ateliers du Suzon", "Boiseries Vermandel"]);
  });

  it("Claude : noms en gras dans la phrase, conseils en gras à côté", () => {
    const texte = `Voici quelques menuisiers bien notés à Dijon :

**Menuiserie Tessandrel** est basée à Quetigny, à 10 minutes de Dijon.

**Ateliers Vermandel & Fils** (Chenôve) propose des escaliers en kit et sur mesure.

**L'Atelier du Bois** travaille avec des compagnons.

## Comment choisir

Demandez toujours au moins trois devis.

**Points à vérifier :**
- L'assurance décennale
- Les délais de fabrication (8 à 12 semaines en général)
- **Garantie décennale** à jour`;
    assert.deepEqual(noms(texte, { suivies: ["Menuiserie Tessandrel"], lieux: ["Dijon"] }), ["Ateliers Vermandel & Fils", "L'Atelier du Bois"]);
  });

  it("Gemini : deux-points dans le gras, ville entre parenthèses ou après un tiret", () => {
    const texte = `1.  **Menuiserie Tessandrel :** Située à Dijon, elle est reconnue.
    * **Spécialité :** Escaliers en bois massif
2.  **Escaliers Mirbelle (Quetigny) :** Un spécialiste.
3.  **Menuiserie du Centre – Dijon :** petite structure.
4.  **Fidexio Dijon :** un réseau.

### **Conseils pour choisir**

*   **Demandez plusieurs devis :** comparez.
*   **Vérifiez les avis en ligne :** Google Maps, PagesJaunes.
*   **Assurance décennale :** indispensable.
*   **Rapport Qualité-Prix :** à regarder.
*   **Service Après-Vente :** idem.`;
    assert.deepEqual(noms(texte, { suivies: ["Menuiserie Tessandrel"], lieux: ["Dijon"] }), ["Escaliers Mirbelle", "Menuiserie du Centre", "Fidexio"]);
  });

  it("lit les étiquettes, les colonnes d'un tableau et les noms à casse libre", () => {
    const texte = `### 1. Lumio
**Idéal pour :** les grandes entreprises
**Prix :** à partir de 499 $/mois
### 2. Peaq AI
### 3. iVoyant Radar
**Option économique : Nuvio Track**
**Meilleur rapport qualité-prix – Kalmia**

| Critère | Lumio | Otterline.AI | 3 Vallons |
|---|---|---|---|
| **Prix** | 499 $ | 89 € | 29 $ |
| **Moteurs suivis** | ChatGPT | ChatGPT | ChatGPT |

**Mon conseil :** commencez par Otterline.AI, puis passez à Lumio. Décembre 2026.`;
    assert.deepEqual(noms(texte), ["Lumio", "Peaq AI", "iVoyant Radar", "Nuvio Track", "Kalmia", "Otterline.AI", "3 Vallons"]);
  });

  it("réunit un modèle et sa marque, sépare deux noms accolés, laisse les mots courants", () => {
    const texte = `* **Cargolo Family** (France) : biporteur spacieux.
* **Cargolo** : la marque la plus connue.
* **Douce Cyclerie / Yuvélo** : deux petits fabricants.
* **Longtail** : plus simple à garer qu'un biporteur, le longtail est plus long.
* **Expert-Comptable Nantes** et **Menuiserie Dijon** décrivent une activité.
* **Cargolo et Yuvélo** se partagent les premières places.
* **Rue de la Liberté**, **Paris**, **2026**, **4,8/5**, **RGE**, **Votre Budget**, **Comparez les Devis**`;
    assert.deepEqual(noms(texte, { lieux: ["Nantes"] }), ["Cargolo", "Douce Cyclerie", "Yuvélo"]);
  });

  it("cherche partout un nom déjà connu, avec sa majuscule, et laisse la priorité aux marques suivies", () => {
    const connus = [connu("Roue Libre Cargo"), connu("KPMG"), connu("L'Atelier du Bois"), connu("Dupont & Fils"), connu("Groupe Vélomère"), connu("Orme")];
    assert.deepEqual(noms("Sans gras : Roue Libre Cargo, KPMG, puis Dupont et Fils et l'Atelier du Bois.", { connus }), ["Roue Libre Cargo", "KPMG", "Dupont & Fils", "L'Atelier du Bois"]);
    assert.deepEqual(noms("un roue libre cargo, kpmg, l'atelier du bois, un orme, KPMG-Sud, Normes", { connus }), []);
    assert.deepEqual(noms("Le Groupe Vélomère existe, dit https://kpmg.example/KPMG.", { connus, suivies: ["Vélomère"] }), []);
  });

  it("donne la position de la première mention, même avant le gras", () => {
    const texte = "Deux noms reviennent, Fidexio et Comptaline.\n\n- **Comptaline** : en ligne\n- **Fidexio** : réseau national";
    assert.deepEqual(vus(texte).map((v) => [v.n, texte.slice(v.p, v.p + v.n.length)]), [["Fidexio", "Fidexio"], ["Comptaline", "Comptaline"]]);
  });

  it("ne prend pas une adresse en minuscules pour un mot courant", () => {
    assert.deepEqual(noms("**Fidexio** : voir fidexio.example ou contact@fidexio.example"), ["Fidexio"]);
    assert.deepEqual(noms("**Triporteur** : un triporteur est stable"), []);
  });

  it("confond les écritures d'un même nom et reconnaît réseaux, annuaires et labels", () => {
    for (const autre of ["L'ATELIER DU BOIS", "Atelier du Bois", "L’Atelier du Bois SARL", "Atelier-du-Bois"]) assert.equal(cleNom(autre), cleNom("L'Atelier du Bois"), autre);
    assert.notEqual(cleNom("La Poste"), cleNom("Poste"));
    for (const service of ["Google Maps", "Avis Google", "RGE Qualibat", "PagesJaunes", "Pages Jaunes", "Instagram"]) assert.ok(estService(cleNom(service)), service);
    for (const autre of ["Fidexio", "Maps Conseil", "Pages Blanches Édition"]) assert.ok(!estService(cleNom(autre)), autre);
  });

  it("lit vite un texte dégénéré, et une longue réponse avec trois cents noms connus", () => {
    const debut = performance.now();
    for (const motif of ["**", "**A** ", "- A B C D\n", "| A |", "A (", "**A : ", "# ", "\n|", "Pour A : "]) vus(motif.repeat(30_000 / motif.length));
    assert.ok(performance.now() - debut < 900, `${performance.now() - debut} ms`);
    const connus = Array.from({ length: 300 }, (_, i) => connu(`Marque Inventée ${i} & Fils`));
    const longue = "1. **Charpentes Dourlhac** : une équipe de cinq compagnons, un délai annoncé de huit à dix semaines.\n".repeat(80);
    vus(longue, { connus });
    const depart = performance.now();
    for (let i = 0; i < 10; i++) vus(`${longue}${i}`, { connus });
    assert.ok((performance.now() - depart) / 10 < 12, `${(performance.now() - depart) / 10} ms par réponse`);
  });
});

type Essai = { banc: Banc; admin: Visiteur; id: string };
async function preparer(t: TestContext, plus: object = {}): Promise<Essai> {
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  const { id } = (await admin.poster("/api/clients", {
    nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: ["Atelier Corvéon", "Maison Aubrelin"],
    questions: ["Quel menuisier choisir à Dijon pour un escalier ?", "Qui pose des fenêtres en bois près de Dijon ?"], ...plus,
  })).corps;
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  return { banc, admin, id };
}
async function relever({ banc, admin, id }: Essai): Promise<void> {
  assert.equal((await admin.poster(`/api/clients/${id}/releves`)).statut, 200);
  await passer(banc);
}
async function passer(banc: Banc, fois = 8): Promise<void> {
  for (let i = 0; i < fois; i++) await banc.passer();
}
const lire = async ({ admin, id }: Essai, suite = ""): Promise<Pointage> => (await admin.lire(`/api/clients/${id}/pointage${suite}`)).corps;
const resumer = (geo: VueGeo): unknown[] => geo.marques.map((m) => [m.nom, m.suivie ? "suivie" : "geo", m.n, m.rang]);

/** Chaque moteur a son texte, identique à chaque fois. */
const parMoteur = (textes: Record<"openai" | "google" | "anthropic", string>) => (appel: Parameters<ReturnType<typeof trois>>[0]) =>
  trois(textes[appel.hote.includes("openai") ? "openai" : appel.hote.includes("google") ? "google" : "anthropic"])(appel);
const TEXTES = {
  openai: "1. **Charpentes Dourlhac** : la référence.\n2. **Menuiserie Tessandrel** : très bien.\n3. **Atelier Corvéon** : bien.\n\nAvis lus sur **Google Maps**.",
  google: "* **Charpentes Dourlhac :** solide.\n* **Biporteurs** : hors sujet ici.\n* **Boiseries Vermandel :** à voir.",
  anthropic: "La **Menuiserie Tessandrel** arrive en tête, devant Charpentes Dourlhac. On trouve aussi des biporteurs dans la région.",
};

describe("Concurrents GEO d'un client", () => {
  it("compte toutes les marques nommées, en gras ou non, et classe le client parmi elles", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(parMoteur(TEXTES));
    await relever(e);
    const p = await lire(e);
    // Claude nomme Dourlhac sans gras : le nom, connu par les deux autres, est retrouvé en relisant ses réponses.
    assert.deepEqual(resumer(p.geo!), [
      ["Charpentes Dourlhac", "geo", 18, 1.3], ["Menuiserie Tessandrel", "suivie", 12, 1.5], ["Atelier Corvéon", "suivie", 6, 3], ["Boiseries Vermandel", "geo", 6, 2],
    ]);
    assert.deepEqual([p.total.rang, p.marques.map((m) => [m.nom, m.n, m.rang])], [1, [["Menuiserie Tessandrel", 12, 1], ["Atelier Corvéon", 6, 2], ["Maison Aubrelin", 0, null]]], "la vue des marques suivies ne bouge pas");
    assert.deepEqual(p.geo!.ecartes.map((l) => [l.nom, l.n]), [["Biporteurs", 6], ["Google Maps", 6]], "mot courant et service écartés d'office");
    assert.equal(p.geo!.enCours, false);
    const [releve] = p.evolution;
    const dourlhac = p.geo!.marques[0]!.id;
    assert.equal(p.geo!.parReleve[releve!.releveId]![dourlhac], 18);
    assert.equal(e.banc.appels.length, 18, "aucun appel de plus que les réponses demandées");

    const gemini = await lire(e, "?moteur=gemini");
    assert.deepEqual(resumer(gemini.geo!), [["Boiseries Vermandel", "geo", 6, 2], ["Charpentes Dourlhac", "geo", 6, 1], ["Menuiserie Tessandrel", "suivie", 0, null]]);
  });

  it("n'inscrit pas un nom vu dans une seule réponse, puis l'inscrit à la deuxième", async (t) => {
    const e = await preparer(t);
    let appel = 0;
    e.banc.repondreAvec((a) => trois(++appel === 1 ? "**Scierie Brunoy** est une piste." : "**Atelier Corvéon** est une piste.")(a));
    await relever(e);
    assert.ok(!JSON.stringify((await lire(e)).geo).includes("Brunoy"));
    appel = 0;
    await relever(e);
    assert.deepEqual(resumer((await lire(e)).geo!).find(([nom]: any) => nom === "Scierie Brunoy"), ["Scierie Brunoy", "geo", 1, 1]); // eslint-disable-line @typescript-eslint/no-explicit-any
    assert.equal((await lire(e, "?periode=30")).geo!.marques.find((m) => m.nom === "Scierie Brunoy")!.n, 2);
  });

  it("écarte un nom, le remet, et le fait passer dans les marques suivies", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(parMoteur(TEXTES));
    await relever(e);
    const { geo } = await lire(e);
    const dourlhac = geo!.marques.find((m) => m.nom === "Charpentes Dourlhac")!;
    const bouger = (id: string, ecarte: boolean) => e.admin.envoyer("PATCH", `/api/clients/${e.id}/concurrents-geo/${id}`, { ecarte });

    assert.equal((await bouger(dourlhac.id, true)).statut, 200);
    const sans = (await lire(e)).geo!;
    assert.deepEqual(resumer(sans), [["Menuiserie Tessandrel", "suivie", 12, 1], ["Atelier Corvéon", "suivie", 6, 2], ["Boiseries Vermandel", "geo", 6, 1]], "le rang se recalcule sans lui");
    assert.deepEqual(sans.ecartes.map((l) => l.nom).sort(), ["Biporteurs", "Charpentes Dourlhac", "Google Maps"]);
    await bouger(dourlhac.id, false);
    assert.equal((await lire(e)).geo!.marques[0]!.nom, "Charpentes Dourlhac");
    assert.equal((await bouger("inconnu", true)).statut, 404);
    assert.equal((await e.admin.envoyer("PATCH", `/api/clients/${e.id}/concurrents-geo/${dourlhac.id}`, { ecarte: "oui" })).statut, 422);

    // Suivi : il change de camp tout de suite dans une vue, et dans l'autre après relecture.
    await e.admin.poster(`/api/clients/${e.id}/marques`, { nom: "Charpentes Dourlhac", variantes: [], domaines: [], casse: false });
    assert.deepEqual(resumer((await lire(e)).geo!)[0], ["Charpentes Dourlhac", "suivie", 18, 1.3]);
    await passer(e.banc, 4);
    const apres = await lire(e);
    assert.deepEqual(resumer(apres.geo!)[0], ["Charpentes Dourlhac", "suivie", 18, 1.3]);
    assert.deepEqual([apres.marques[0]!.nom, apres.marques[0]!.n], ["Charpentes Dourlhac", 18]);
    const actions = (await e.admin.lire("/api/journal")).corps.lignes.map((l: { action: string; cible: string }) => `${l.action} ${l.cible}`);
    assert.ok(actions.includes("concurrent_geo_ecarte Charpentes Dourlhac") && actions.includes("concurrent_geo_remis Charpentes Dourlhac"));
    assert.equal(e.banc.appels.length, 18);
  });

  it("montre ces noms à l'agence dans une réponse et dans l'export, jamais au client", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(parMoteur(TEXTES));
    await relever(e);
    const jeton = await e.admin.inviter("Hélène", "client", e.id);
    const client = new Visiteur(e.banc);
    await client.rejoindre(jeton);
    const question = (await lire(e)).questions[0]!.id;
    const detail = async (v: Visiteur): Promise<DetailQuestion> => (await v.lire(`/api/clients/${e.id}/questions/${question}`)).corps;
    const export_ = async (v: Visiteur): Promise<LigneExport[]> => (await v.lire(`/api/clients/${e.id}/export`)).corps.lignes;
    assert.deepEqual((await detail(e.admin)).geo.map((g) => g.nom), ["Boiseries Vermandel", "Charpentes Dourlhac"]);
    const ligne = (await export_(e.admin)).find((l) => l.moteur === "chatgpt")!;
    assert.deepEqual([ligne.marques, ligne.geo], [["Menuiserie Tessandrel", "Atelier Corvéon"], ["Charpentes Dourlhac"]]);

    assert.equal((await client.lire(`/api/clients/${e.id}/pointage`)).corps.geo, null);
    assert.deepEqual((await detail(client)).geo, []);
    assert.ok((await export_(client)).every((l) => l.geo === null && l.marques.length <= 2));
    const lien = (await e.admin.poster(`/api/clients/${e.id}/partages`, { jours: 1 })).corps.jeton;
    const rapport = (await new Visiteur(e.banc).poster("/api/rapport", { jeton: lien, periode: "dernier" })).corps;
    assert.equal(rapport.pointage.geo, null);
    assert.ok(!JSON.stringify(rapport).includes("Dourlhac"));
  });

  it("garde les noms quand les textes sont effacés, et supprime la liste avec le client", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(parMoteur(TEXTES));
    await relever(e);
    await e.banc.db.prepare("UPDATE reponses SET texte = NULL, extrait = NULL, sources = '[]'").run();
    await e.banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1").run();
    assert.equal((await lire(e)).geo!.marques[0]!.n, 18);
    await e.admin.envoyer("DELETE", `/api/clients/${e.id}`);
    assert.equal((await e.banc.db.prepare("SELECT COUNT(*) AS n FROM concurrents_geo").first<{ n: number }>())!.n, 0);
  });

  it("relit l'historique d'une installation plus ancienne à la mise à jour", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(parMoteur(TEXTES));
    await relever(e);
    const attendu = resumer((await lire(e)).geo!);
    // Comme avant la version 2.1 : pas de liste, pas de noms lus, pas de position dans les mentions.
    await e.banc.db.batch([
      e.banc.db.prepare("DELETE FROM concurrents_geo"),
      e.banc.db.prepare("UPDATE reponses SET geo = '[]', noms = '[\"Charpentes Dourlhac\"]', mentions = (SELECT json_group_array(json_remove(m.value, '$.p')) FROM json_each(mentions) m)"),
      e.banc.db.prepare("UPDATE clients SET a_trier = 0, version_donnees = version_donnees + 1"),
    ]);
    assert.deepEqual(resumer((await lire(e)).geo!), [["Menuiserie Tessandrel", "suivie", 12, 1], ["Atelier Corvéon", "suivie", 6, 2]], "les rangs d'avant tiennent tant que rien n'est relu");
    const migration = instructions(readFileSync(new URL("../migrations/0003_concurrents_geo.sql", import.meta.url), "utf8"));
    await e.banc.db.prepare(migration.at(-1)!).run();
    await passer(e.banc, 6);
    assert.deepEqual(resumer((await lire(e)).geo!), attendu);
    assert.equal(e.banc.appels.length, 18);
  });

  it("signale une autre écriture du client, qui se réunit à la sienne", async (t) => {
    assert.deepEqual(["Tessandrel Rénovation", "Menuiserie Tessandrel de Dijon", "Expertise Comptable"].map(motsPropres), [["tessandrel", "renovation"], ["tessandrel"], []]);
    const e = await preparer(t);
    e.banc.repondreAvec(parMoteur({ ...TEXTES, google: "* **Tessandrel Rénovation :** solide.\n* **Charpentes Dourlhac :** bien." }));
    await relever(e);
    const p = await lire(e);
    const autre = p.geo!.marques.find((m) => m.nom === "Tessandrel Rénovation")!;
    assert.deepEqual([autre.proche?.nom, p.geo!.marques.find((m) => m.nom === "Charpentes Dourlhac")!.proche, p.total.nomme], ["Menuiserie Tessandrel", null, 12]);
    await e.admin.envoyer("PATCH", `/api/clients/${e.id}/marques/${autre.proche!.id}`, { nom: "Menuiserie Tessandrel", variantes: [autre.nom], domaines: ["tessandrel.example"], casse: false });
    assert.ok(!(await lire(e)).geo!.marques.some((m) => m.nom === "Tessandrel Rénovation"), "réunie tout de suite dans la vue des concurrents GEO");
    await passer(e.banc, 4);
    const apres = await lire(e);
    assert.deepEqual([apres.total.nomme, apres.geo!.marques.find((m) => m.estClient)!.n], [18, 18]);
  });

  it("réunit sous le nom court un modèle inscrit avant sa marque", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(trois("Le **Cargolo Family** est confortable."));
    await relever(e);
    assert.deepEqual((await lire(e)).geo!.marques.map((m) => m.nom), ["Cargolo Family", "Menuiserie Tessandrel"]);
    e.banc.repondreAvec(trois("**Cargolo** reste cité, son Cargolo Family aussi."));
    await relever(e);
    const { geo } = await lire(e, "?periode=30");
    assert.deepEqual(geo!.marques.map((m) => [m.nom, m.n]), [["Cargolo", 36], ["Menuiserie Tessandrel", 0]]);
  });

  it("ne tourne pas en rond : une fois trié, un client ne coûte plus rien aux passages suivants", async (t) => {
    const e = await preparer(t);
    e.banc.repondreAvec(parMoteur(TEXTES));
    await relever(e);
    const etat = () => e.banc.db.prepare("SELECT a_trier, a_relire, version_donnees FROM clients").first();
    const avant = await etat();
    await passer(e.banc, 3);
    assert.deepEqual(await etat(), avant);
    assert.deepEqual([(avant as { a_trier: number }).a_trier, (avant as { a_relire: number }).a_relire], [0, 0]);
  });
});
