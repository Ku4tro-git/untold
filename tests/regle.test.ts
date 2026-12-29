// La règle du terrain et les phrases qui la racontent. Rien ici ne touche à la base.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { anciennete, lireCase, palierDe, positionDe, rejouer } from "../src/commun/jeu.ts";
import type { Manche, Piste } from "../src/commun/types.ts";
import { enjeux, intituler, justifier, nommerTrophee, phrasePalier, raconterManche } from "../src/interface/jeu.ts";

const manche = (suite: Partial<Manche>): Manche => ({ releve: "r", date: 0, cases: 24, tenues: 7, aDefendre: 0, aConfirmer: 0, disputees: 0, adverses: 0, libres: 17, prises: 0, perdues: 0, ...suite });
const plat = (texte: string): string => texte.replace(/\s/g, " ");

describe("Une case", () => {
  it("va à la marque au-delà de la moitié, sans concurrent nommé davantage", () => {
    assert.equal(lireCase({ n: 3, nomme: 2, rival: 2 }), "t", "à égalité, elle va à la marque");
    assert.equal(lireCase({ n: 3, nomme: 2, rival: 3 }), "d");
    assert.equal(lireCase({ n: 4, nomme: 2, rival: 0 }), "l", "la moitié pile ne suffit pas");
    assert.equal(lireCase({ n: 3, nomme: 0, rival: 2 }), "a");
    assert.equal(lireCase({ n: 3, nomme: 0, rival: 1 }), "l");
  });

  it("ne change de main qu'après deux relevés d'accord, dans les deux sens", () => {
    assert.deepEqual(rejouer("ltltl"), [false, false, false, false, false], "une alternance ne gagne rien");
    assert.deepEqual(rejouer("lttlt"), [false, false, true, true, true], "un seul relevé contraire ne fait rien perdre");
    assert.deepEqual(rejouer("ttll"), [false, true, true, false]);
  });

  it("porte la position de sa dernière lecture", () => {
    const attendues = { t: "a_confirmer", tt: "tenue", ttl: "a_defendre", ttll: "libre", la: "adverse", ld: "disputee" } as const;
    for (const [passe, position] of Object.entries(attendues)) assert.equal(positionDe(passe), position, passe);
  });

  it("compte son ancienneté depuis le premier relevé qui l'a donnée", () => {
    assert.equal(anciennete("lttt"), 3);
    assert.equal(anciennete("ltttl"), 4, "le relevé contraire compte tant que la case n'est pas perdue");
  });

  it("traverse un relevé où la question n'a pas été posée", () => {
    assert.equal(positionDe("t.t"), "tenue");
    assert.equal(rejouer("tt.").at(-1), true);
  });

  it("garde ce qui était acquis avant la première manche conservée", () => {
    assert.deepEqual(rejouer("Tltl"), [true, true, true, true]);
    assert.equal(positionDe("T"), "tenue");
    assert.equal(positionDe("Ll"), "libre");
    assert.equal(anciennete("Tttl"), 4);
  });
});

describe("Les phrases du terrain", () => {
  it("racontent un relevé sans en rajouter", () => {
    assert.equal(plat(raconterManche(manche({ prises: 3, perdues: 1 }))), "3 cases gagnées, 1 perdue");
    assert.equal(plat(raconterManche(manche({ prises: 1 }))), "1 case gagnée");
    assert.equal(plat(raconterManche(manche({ perdues: 2 }))), "2 cases perdues");
    assert.equal(raconterManche(manche({})), "aucune case n'a changé de main");
  });

  it("disent ce que le prochain relevé décidera", () => {
    assert.equal(plat(enjeux(manche({ aConfirmer: 4, aDefendre: 2 }))), "4 cases à confirmer et 2 à défendre");
    assert.equal(plat(enjeux(manche({ aDefendre: 1 }))), "1 case à défendre");
    assert.equal(enjeux(manche({})), "");
  });

  it("donnent le palier et ce qui manque", () => {
    assert.equal(palierDe(0, 24).rang, 0);
    assert.equal(plat(phrasePalier(manche({}))), "Palier Écho. Il manque 4 cases pour Bouche-à-oreille.");
    assert.equal(phrasePalier(manche({ tenues: 24, libres: 0 })), "Palier Évidence, le dernier.");
  });

  it("nomment un trophée par son sujet quand il en a un", () => {
    assert.equal(nommerTrophee({ genre: "devant", sujet: "Fidexio" }), "Devant Fidexio");
    assert.equal(nommerTrophee({ genre: "theme", sujet: "Escaliers" }), "Escaliers au complet");
    assert.equal(nommerTrophee({ genre: "mission", sujet: "Réécrire la page fenêtres" }), "Mission accomplie");
  });

  const piste: Piste = { cle: "question:q", genre: "question", enjeu: 1, moteurs: ["gemini"], question: { id: "q", texte: "Quel artisan choisir ?" }, domaine: null, url: null, titrePage: null, k: 1, n: 9, marques: [{ id: "m", nom: "Atelier Corvéon", n: 6 }], sites: [], robots: [] };
  it("justifient une piste avec ses chiffres, au singulier comme au pluriel", () => {
    assert.equal(plat(justifier(piste)), "Marque nommée dans 1 réponse sur 9, Atelier Corvéon (6) à sa place. À prendre chez Gemini.");
    assert.equal(plat(justifier({ ...piste, k: 2, marques: [], moteurs: ["chatgpt", "gemini", "claude"] })), "Marque nommée dans 2 réponses sur 9, et aucun concurrent suivi ne s'impose. À prendre chez les trois moteurs.");
    assert.equal(intituler({ ...piste, genre: "page", url: "https://www.exemple.fr/devis/" }), "Faire citer exemple.fr/devis");
  });
});
