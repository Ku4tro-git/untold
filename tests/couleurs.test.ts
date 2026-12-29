// Couleurs : deux pour le client, cinq pour ses concurrents. La palette se mesure, et la couleur d'une marque ne bouge pas.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, type TestContext } from "node:test";
import type { FicheClient, MarqueSuivie, Pointage, VueSources } from "../src/commun/types.ts";
import { CleLogicielle, demarrer, instructions, trois, Visiteur, type Banc } from "./outils.ts";

type Triplet = [number, number, number];
const lineaire = (hex: string): Triplet => [1, 3, 5].map((i) => {
  const c = parseInt(hex.slice(i, i + 2), 16) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}) as Triplet;
const contraste = (a: string, b: string): number => {
  const [clair, fonce] = [a, b].map((h) => { const [r, v, bl] = lineaire(h); return 0.2126 * r + 0.7152 * v + 0.0722 * bl; }).sort((x, y) => y - x) as [number, number];
  return (clair + 0.05) / (fonce + 0.05);
};
/** Espace OKLab : une même distance s'y voit à peu près pareil d'une teinte à l'autre. */
const oklab = ([r, v, b]: Triplet): Triplet => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * v + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * v + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * v + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
/** Ce que voit une personne privée des cônes rouges ou verts, d'après Machado, Oliveira et Fernandes, 2009. */
const VISIONS: Record<string, { matrice: Triplet[]; ecart: number }> = {
  "courante": { matrice: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], ecart: 15 },
  "sans les rouges": { matrice: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]], ecart: 8 },
  "sans les verts": { matrice: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]], ecart: 8 },
};
const vue = (hex: string, matrice: Triplet[]): Triplet => {
  const couleur = lineaire(hex);
  return oklab(matrice.map((ligne) => Math.max(0, Math.min(1, ligne[0] * couleur[0] + ligne[1] * couleur[1] + ligne[2] * couleur[2]))) as Triplet);
};
const distance = (a: Triplet, b: Triplet): number => 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const STYLE = readFileSync(new URL("../src/interface/style.css", import.meta.url), "utf8");
const jetons = (depuis: string): Record<string, string> => {
  const bloc = STYLE.slice(STYLE.indexOf(depuis));
  return Object.fromEntries([...bloc.slice(0, bloc.indexOf("}")).matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, nom, valeur]) => [nom!, valeur!]));
};
const THEMES = { clair: jetons(":root {"), sombre: jetons(':root:not([data-theme="light"]) {'), "sombre choisi": jetons(':root[data-theme="dark"] {') };
const SERIES = ["client", "cite", "teinte-1", "teinte-2", "teinte-3", "teinte-4", "teinte-5"];

describe("Palette", () => {
  it("les deux façons d'obtenir le thème sombre donnent les mêmes couleurs", () => assert.deepEqual(THEMES.sombre, THEMES["sombre choisi"]));

  for (const theme of ["clair", "sombre"] as const) {
    const t = THEMES[theme];
    it(`${theme} : les sept couleurs se détachent du fond, les textes se lisent`, () => {
      for (const fond of ["page", "carte"]) {
        // Les concurrents ont des teintes plus claires : la légende écrit leur nom et leur valeur à côté de chaque ligne.
        for (const nom of [...SERIES, "neutre"]) assert.ok(contraste(t[nom]!, t[fond]!) >= (nom.startsWith("teinte") ? 2 : 3), `${nom} sur ${fond} : ${contraste(t[nom]!, t[fond]!).toFixed(2)}`);
        for (const nom of ["texte", "texte-2", "texte-3", "hausse", "baisse", "alerte"]) assert.ok(contraste(t[nom]!, t[fond]!) >= 4.5, `${nom} sur ${fond}`);
      }
      for (const nom of ["texte", "texte-2", "texte-3"]) assert.ok(contraste(t[nom]!, t.haut!) >= 4.5, `${nom} sur haut : ${contraste(t[nom]!, t.haut!).toFixed(2)}`);
      assert.ok(contraste(t["sur-tenue"]!, t.tenue!) >= 4.5, "le mot écrit dans une case tenue");
      assert.ok(contraste(t["alerte"]!, t["alerte-fond"]!) >= 4.5 && contraste(t["baisse"]!, t["erreur-fond"]!) >= 4.5, "les messages sur leur fond");
      for (const fond of ["surligne", "surligne-site"]) assert.ok(contraste(t.texte!, t[fond]!) >= 7, `texte sur ${fond}`);
    });
    it(`${theme} : un texte écrit sur une barre ou un bloc teinté se lit`, () => {
      // Les teintes se mélangent dans style.css : on relit chaque part de couleur, puis on refait le mélange.
      const part = (debut: string): number => Number(STYLE.slice(STYLE.indexOf(debut)).match(/color-mix\(in srgb, var\(--[\w-]+\) (\d+)%/)![1]) / 100;
      const meler = (nom: string, p: number): string => `#${[1, 3, 5].map((i) => Math.round(p * parseInt(t[nom]!.slice(i, i + 2), 16) + (1 - p) * parseInt(t.carte!.slice(i, i + 2), 16)).toString(16).padStart(2, "0")).join("")}`;
      const tons = ["ton-hausse", "gris", "ton-alerte", "ton-baisse"];
      const blocs = [...[1, 2, 3].map((n) => meler("etape", part(`.palier-${n} {`))), ...tons.map((nom) => meler(nom, part(".blocs > :is(")))];
      for (const bloc of blocs) assert.ok(contraste(t.texte!, bloc) >= 4.5, `texte sur ${bloc} : ${contraste(t.texte!, bloc).toFixed(2)}`);
      const barres = [t.haut!, t["surligne-site"]!, ...tons.map((nom) => meler(nom, part(".themes .fond")))];
      for (const barre of barres) for (const nom of ["texte", "texte-2"]) assert.ok(contraste(t[nom]!, barre) >= 4.5, `${nom} sur ${barre} : ${contraste(t[nom]!, barre).toFixed(2)}`);
    });
    it(`${theme} : deux couleurs ne se confondent jamais, daltonisme compris`, () => {
      for (const [vision, { matrice, ecart }] of Object.entries(VISIONS)) {
        for (const [i, a] of SERIES.entries()) {
          for (const b of SERIES.slice(i + 1)) {
            // Le bleu ne croise jamais une couleur de concurrent sur un graphique.
            if (vision !== "courante" && b.startsWith("teinte") && a === "cite") continue;
            const mesure = distance(vue(t[a]!, matrice), vue(t[b]!, matrice));
            assert.ok(mesure >= ecart, `vision ${vision}, ${a} et ${b} : ${mesure.toFixed(1)} pour ${ecart} attendus`);
          }
        }
      }
    });
  }
});

const NOMS = ["Atelier Corvéon", "Escaliers Mirbelle", "Maison Aubrelin", "Ateliers Morvelin", "Fenêtrier Bourdelais", "Escaldre", "Boiseries Vermandel"];
async function preparer(t: TestContext, concurrents: string[]): Promise<{ banc: Banc; admin: Visiteur; id: string }> {
  const banc = await demarrer({ variables: { TACHES_PAR_MOTEUR: "10" } });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  await admin.envoyer("PATCH", "/api/reglages", { plafond: 1000 });
  const { id } = (await admin.poster("/api/clients", { nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: null, concurrents, questions: ["Quel menuisier choisir à Dijon ?"] })).corps;
  return { banc, admin, id };
}
type Essai = Awaited<ReturnType<typeof preparer>>;
const lireFiche = async ({ admin, id }: Essai): Promise<MarqueSuivie[]> => ((await admin.lire(`/api/clients/${id}`)).corps as FicheClient).marques;
const couleurs = async (e: Essai): Promise<Record<string, number | null>> => Object.fromEntries((await lireFiche(e)).map((m) => [m.nom, m.couleur]));
const retirer = async (e: Essai, nom: string): Promise<void> => {
  const { id } = (await lireFiche(e)).find((m) => m.nom === nom)!;
  assert.equal((await e.admin.envoyer("DELETE", `/api/clients/${e.id}/marques/${id}`)).statut, 200);
};
const ajouter = (e: Essai, nom: string) => e.admin.poster(`/api/clients/${e.id}/marques`, { nom, variantes: [], domaines: [], casse: false });

describe("Couleur d'un concurrent", () => {
  it("va aux cinq premiers déclarés, jamais au client", async (t) => {
    const e = await preparer(t, NOMS);
    assert.deepEqual(await couleurs(e), {
      "Menuiserie Tessandrel": null, "Atelier Corvéon": 1, "Escaliers Mirbelle": 2, "Maison Aubrelin": 3, "Ateliers Morvelin": 4, "Fenêtrier Bourdelais": 5, "Escaldre": null, "Boiseries Vermandel": null,
    });
  });

  it("reste à sa marque quand une autre part, et la place libre revient au plus ancien qui attendait", async (t) => {
    const e = await preparer(t, NOMS.slice(0, 6));
    await retirer(e, "Escaliers Mirbelle");
    assert.deepEqual(await couleurs(e), { "Menuiserie Tessandrel": null, "Atelier Corvéon": 1, "Maison Aubrelin": 3, "Ateliers Morvelin": 4, "Fenêtrier Bourdelais": 5, "Escaldre": 2 });
    // Plus personne n'attend : la couleur suivante est gardée pour le prochain concurrent ajouté.
    await retirer(e, "Maison Aubrelin");
    assert.equal((await ajouter(e, "Boiseries Vermandel")).statut, 200);
    assert.equal((await ajouter(e, "Charpentes Dourlhac")).statut, 200);
    assert.deepEqual(await couleurs(e), { "Menuiserie Tessandrel": null, "Atelier Corvéon": 1, "Ateliers Morvelin": 4, "Fenêtrier Bourdelais": 5, "Escaldre": 2, "Boiseries Vermandel": 3, "Charpentes Dourlhac": null });
    // Le départ d'une marque sans couleur ne change rien aux autres.
    const avant = await couleurs(e);
    await retirer(e, "Charpentes Dourlhac");
    delete avant["Charpentes Dourlhac"];
    assert.deepEqual(await couleurs(e), avant);
  });

  it("est la même dans le pointage, les concurrents GEO et le rapport, quel que soit le rang", async (t) => {
    const e = await preparer(t, NOMS.slice(0, 2));
    e.banc.repondreAvec(trois("**Escaliers Mirbelle** d'abord, puis **Atelier Corvéon**, **Menuiserie Tessandrel** et **Charpentes Dourlhac**."));
    await e.admin.poster(`/api/clients/${e.id}/releves`);
    for (let i = 0; i < 6; i++) await e.banc.passer();
    const p = (await e.admin.lire(`/api/clients/${e.id}/pointage`)).corps as Pointage;
    const parNom = (marques: Array<{ nom: string; couleur: number | null }>): Record<string, number | null> => Object.fromEntries(marques.map((m) => [m.nom, m.couleur]));
    const attendues = { "Menuiserie Tessandrel": null, "Atelier Corvéon": 1, "Escaliers Mirbelle": 2 };
    assert.deepEqual(parNom(p.marques), attendues);
    assert.deepEqual(parNom(p.geo!.marques), { ...attendues, "Charpentes Dourlhac": null });
    const { jeton } = (await e.admin.poster(`/api/clients/${e.id}/partages`, { jours: 7 })).corps;
    assert.deepEqual(parNom((await new Visiteur(e.banc).poster("/api/rapport", { jeton, periode: "dernier" })).corps.pointage.marques), attendues);
    assert.equal(((await e.admin.lire(`/api/clients/${e.id}/sources`)).corps as VueSources).n, 9);
  });

  it("se donne aux fiches déjà créées lors de la mise à jour", async (t) => {
    const e = await preparer(t, NOMS);
    await e.banc.db.prepare("UPDATE marques SET couleur = NULL").run();
    const [, attribuer] = instructions(readFileSync(new URL("../migrations/0004_couleurs.sql", import.meta.url), "utf8"));
    await e.banc.db.prepare(attribuer!).run();
    assert.deepEqual(Object.values(await couleurs(e)), [null, 1, 2, 3, 4, 5, null, null]);
  });
});
