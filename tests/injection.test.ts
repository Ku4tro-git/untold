// Injection SQL : ce que tape un visiteur, ou ce que répond une IA, ne doit jamais devenir un morceau de requête.
// La première partie relit le code du serveur et suit chaque texte SQL jusqu'à son origine. La seconde attaque un vrai Worker.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";
import { demarrer, trois, Visiteur, type Banc } from "./outils.ts";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
type Fichiers = Record<string, string>;
const lireSources = (): Fichiers => Object.fromEntries(["serveur", "commun"].flatMap((dossier) =>
  readdirSync(`${SRC}${dossier}`, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => [`${dossier}/${f}`, readFileSync(`${SRC}${dossier}/${f}`, "utf8")])));

type Fonction = ts.ArrowFunction | ts.FunctionDeclaration | ts.FunctionExpression;
const estFonction = (n: ts.Node): n is Fonction => ts.isArrowFunction(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n);
const visiter = (n: ts.Node, agir: (n: ts.Node) => void): void => { agir(n); n.forEachChild((e) => { visiter(e, agir); }); };

/**
 * Requêtes dont un morceau ne vient pas du code. Un texte est sûr s'il est écrit en toutes lettres, ou composé de textes sûrs :
 * constantes, choix entre deux textes, rangs d'une liste. Le paramètre d'une fonction est sûr si tous ses appels le sont.
 * Dans le doute, la requête est signalée : une valeur passe par .bind(), pas par le texte.
 */
function requetesDouteuses(fichiers: Fichiers): { vues: number; douteuses: string[] } {
  const api = new API();
  try {
    const sources = Object.entries(fichiers).map(([nom, texte]) => ({ nom, arbre: api.createSourceFile(`/${nom}`, texte).sourceFile as ts.SourceFile }));
    const appels: ts.CallExpression[] = [];
    const constantes = new Map<string, ts.VariableDeclaration[]>();
    for (const { arbre } of sources) visiter(arbre, (n) => {
      if (ts.isCallExpression(n)) appels.push(n);
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) constantes.set(n.name.text, [...(constantes.get(n.name.text) ?? []), n]);
    });
    const fichierDe = (n: ts.Node): ts.Node => { while (n.parent) n = n.parent; return n; };
    const estConstante = (d: ts.VariableDeclaration): boolean => (d.parent.flags & ts.NodeFlags.Const) !== 0;

    /** Déclaration la plus proche qui porte ce nom, puis celle d'un autre fichier si le nom est importé. */
    const declarer = (nom: string, depuis: ts.Node): ts.VariableDeclaration | ts.ParameterDeclaration | undefined => {
      for (let n: ts.Node | undefined = depuis.parent; n; n = n.parent) {
        if (estFonction(n)) {
          const parametre = n.parameters.find((p) => new RegExp(`\\b${nom}\\b`).test(p.name.getText()));
          if (parametre) return parametre;
        }
        const ici = constantes.get(nom)?.find((d) => d.parent.parent.parent === n);
        if (ici) return ici;
        // Variable de boucle, ou nom sorti d'un objet : son origine n'est pas suivie.
        if (ts.isForOfStatement(n) && new RegExp(`\\b${nom}\\b`).test(n.initializer.getText())) return undefined;
      }
      const ailleurs = (constantes.get(nom) ?? []).filter((d) => ts.isSourceFile(d.parent.parent.parent) && fichierDe(d) !== fichierDe(depuis));
      return ailleurs.length === 1 ? ailleurs[0] : undefined;
    };

    const enCours = new Set<ts.Node>();
    const sur = (n: ts.Node): boolean => {
      if (enCours.has(n)) return false;
      enCours.add(n);
      try { return juger(n); } finally { enCours.delete(n); }
    };
    const juger = (n: ts.Node): boolean => {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isNumericLiteral(n)) return true;
      if (ts.isTemplateExpression(n)) return n.templateSpans.every((s) => sur(s.expression));
      if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) return sur(n.expression);
      if (ts.isBinaryExpression(n)) return sur(n.left) && sur(n.right);
      if (ts.isConditionalExpression(n)) return sur(n.whenTrue) && sur(n.whenFalse);
      if (ts.isArrayLiteralExpression(n)) return n.elements.every(sur);
      if (ts.isArrowFunction(n)) return !ts.isBlock(n.body) && sur(n.body);
      if (ts.isIdentifier(n)) {
        const d = declarer(n.text, n);
        if (!d) return false;
        if (ts.isVariableDeclaration(d)) return estConstante(d) && d.initializer !== undefined && sur(d.initializer);
        return parametreSur(d);
      }
      if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
        const d = declarer(n.expression.text, n);
        let objet = d && ts.isVariableDeclaration(d) && estConstante(d) ? d.initializer : undefined;
        while (objet && (ts.isAsExpression(objet) || ts.isSatisfiesExpression(objet))) objet = objet.expression;
        const champ = objet && ts.isObjectLiteralExpression(objet) ? objet.properties.find((p) => p.name?.getText() === n.name.text) : undefined;
        return champ !== undefined && ts.isPropertyAssignment(champ) && sur(champ.initializer);
      }
      if (ts.isCallExpression(n)) {
        // liste.map(f).join("...") : la liste peut être quelconque, c'est f qui dit ce qu'elle écrit.
        if (ts.isPropertyAccessExpression(n.expression)) {
          if (n.expression.name.text === "join") return n.arguments.every(sur) && sur(n.expression.expression);
          return n.expression.name.text === "map" && sur(n.arguments[0]!);
        }
        if (!ts.isIdentifier(n.expression)) return false;
        const d = declarer(n.expression.text, n);
        // Une fonction reçue en paramètre : ce qu'elle écrit est jugé là où elle est donnée.
        if (d && ts.isParameterDeclaration(d)) return parametreSur(d);
        return d !== undefined && d.initializer !== undefined && ts.isArrowFunction(d.initializer) && sur(d.initializer);
      }
      return false;
    };

    /** Valeurs données à un paramètre : par la liste que .map parcourt, ou par tous les appels de la fonction. */
    const parametreSur = (p: ts.ParameterDeclaration): boolean => {
      const fonction = p.parent as Fonction;
      const rang = fonction.parameters.indexOf(p);
      if (!ts.isIdentifier(p.name) || p.dotDotDotToken) return false;
      const parent = fonction.parent;
      if (ts.isCallExpression(parent)) {
        const rangArgument = parent.arguments.indexOf(fonction as ts.ArrowFunction);
        if (ts.isPropertyAccessExpression(parent.expression)) return parent.expression.name.text === "map" && (rang === 1 || (rang === 0 && sur(parent.expression.expression)));
        // Donnée à une fonction du même fichier : juger les appels que celle-ci en fait.
        const d = ts.isIdentifier(parent.expression) ? declarer(parent.expression.text, parent) : undefined;
        const recue = d && ts.isVariableDeclaration(d) && d.initializer && ts.isArrowFunction(d.initializer) ? d.initializer.parameters[rangArgument] : undefined;
        return recue !== undefined && ts.isIdentifier(recue.name) && appelsSurs(recue, rang);
      }
      // Fonction rendue par une autre, comme lierA(...) : ses appels passent par la constante qui la reçoit.
      const rendue = ts.isArrowFunction(parent);
      const porteur = rendue ? parent.parent : parent;
      if (!ts.isVariableDeclaration(porteur) || !ts.isIdentifier(porteur.name)) return false;
      if (!rendue) return appelsSurs(porteur, rang);
      const nom = porteur.name.text;
      // Chaque appel est gardé dans une constante, dont on suit les appels, ou servi aussitôt : lierA(...)(sql).
      const servie = (a: ts.CallExpression): boolean => {
        const autour = a.parent;
        if (ts.isVariableDeclaration(autour)) return appelsSurs(autour, rang);
        return ts.isCallExpression(autour) && autour.expression === a && autour.arguments[rang] !== undefined && sur(autour.arguments[rang]);
      };
      const siens = appels.filter((a) => a.expression.getText() === nom);
      return siens.length > 0 && siens.every(servie);
    };
    const appelsSurs = (d: ts.VariableDeclaration | ts.ParameterDeclaration, rang: number): boolean => {
      const nom = d.name.getText();
      const siens = appels.filter((a) => ts.isIdentifier(a.expression) && a.expression.text === nom && declarer(nom, a) === d);
      // Donnée à .map, la fonction reçoit chaque élément de la liste.
      const parMap = appels.filter((a) => ts.isPropertyAccessExpression(a.expression) && a.expression.name.text === "map" && a.arguments[0]?.getText() === nom && declarer(nom, a) === d);
      return siens.length + parMap.length > 0
        && siens.every((a) => a.arguments[rang] !== undefined && sur(a.arguments[rang]))
        && parMap.every((a) => rang === 1 || sur((a.expression as ts.PropertyAccessExpression).expression));
    };

    const requetes = appels.filter((a) => ts.isPropertyAccessExpression(a.expression)
      && (a.expression.name.text === "prepare" || (a.expression.name.text === "exec" && /\bdb$/i.test(a.expression.expression.getText()))));
    const douteuses = requetes.filter((a) => !a.arguments[0] || !sur(a.arguments[0])).map((a) => {
      const arbre = fichierDe(a);
      const { nom } = sources.find((s) => s.arbre === arbre)!;
      return `${nom}:${fichiers[nom]!.slice(0, a.getStart()).split("\n").length} ${a.getText().replace(/\s+/g, " ").slice(0, 120)}`;
    });
    return { vues: requetes.length, douteuses };
  } finally {
    api.close();
  }
}

describe("Requêtes écrites par le code seul", () => {
  it("ne colle aucune valeur extérieure dans une requête du serveur", () => {
    const { vues, douteuses } = requetesDouteuses(lireSources());
    assert.ok(vues > 300, `${vues} requêtes trouvées : la relecture ne voit plus le code du serveur`);
    assert.deepEqual(douteuses, [], "Passez la valeur par .bind(), avec ?1, ?2… dans le texte. Pour prepare(sql), cherchez parmi les appels qui donnent ce sql");
  });

  it("repère une saisie collée dans une requête, même par un détour", () => {
    const pieges = {
      directe: "const f = (db, corps) => db.prepare(`SELECT 1 FROM clients WHERE nom = '${corps.nom}'`);",
      ajoutee: "const f = (db, nom) => db.prepare(\"SELECT 1 FROM clients WHERE nom = '\" + nom + \"'\");",
      constante: "const f = (db, url) => { const TRI = url.searchParams.get('tri'); return db.prepare(`SELECT 1 FROM clients ORDER BY ${TRI}`); };",
      variable: "const f = (db, corps) => { let sql = 'SELECT 1'; sql += corps.nom; return db.prepare(sql); };",
      fonction: "const f = (db, corps) => { const lier = (sql) => db.prepare(sql).bind(1); lier('SELECT 1'); return lier(`SELECT ${corps.nom}`); };",
      rendue: "const lierA = (db) => (sql) => db.prepare(sql); const f = (db, corps) => { lierA(db)('SELECT 1'); return lierA(db)(`SELECT ${corps.nom}`); };",
      liste: "const f = (db, ids) => db.prepare(`SELECT 1 FROM clients WHERE id IN (${ids.map((id) => `'${id}'`).join(', ')})`);",
      boucle: "const f = (db, corps) => { for (const [champ] of Object.entries(corps)) db.prepare(`UPDATE clients SET ${champ} = ?1`); };",
      execution: "const f = (env, corps) => env.DB.exec(corps.sql);",
    };
    for (const [nom, code] of Object.entries(pieges)) assert.equal(requetesDouteuses({ [`serveur/${nom}.ts`]: code }).douteuses.length, 1, nom);
    const sain = "const NOMS = ['a', 'b'] as const; const f = (db, corps, ids) => db.prepare(`SELECT ${NOMS.map((n) => `SUM(${n})`).join(', ')}, ${ids.map((_, i) => `?${i + 2}`).join(', ')} FROM clients WHERE nom = ?1`).bind(corps.nom, ...ids);";
    assert.deepEqual(requetesDouteuses({ "serveur/sain.ts": sain }), { vues: 1, douteuses: [] });
  });
});

const PIEGES = ["' OR '1'='1", "'; DROP TABLE questions; --", "') OR 1=1 --", "\" OR \"\"=\"", "' UNION SELECT nom FROM utilisateurs --", "?1); DELETE FROM clients; --"];

describe("Attaques contre un vrai Worker", () => {
  let banc: Banc;
  let admin: Visiteur;
  let site = "";
  const compter = async (): Promise<unknown> => (await banc.db.prepare(
    "SELECT (SELECT COUNT(*) FROM sqlite_master) AS objets, (SELECT COUNT(*) FROM clients) AS clients, (SELECT COUNT(*) FROM questions) AS questions, (SELECT COUNT(*) FROM utilisateurs) AS comptes",
  ).first());

  before(async () => {
    banc = await demarrer();
    admin = new Visiteur(banc);
    await admin.installer();
    site = (await admin.poster("/api/clients", { nom: "Menuiserie Tessandrel", domaines: ["tessandrel.example"], ville: "Dijon", concurrents: ["Charpentes Dourlhac"], questions: ["Quel menuisier choisir à Dijon ?"] })).corps.id;
  });
  after(() => banc.fermer());

  it("n'ouvre aucune session par le formulaire de connexion", async () => {
    for (const piege of PIEGES) {
      const voleur = new Visiteur(banc);
      const essais = [
        await voleur.poster("/api/connexion/sel", { email: piege }),
        await voleur.poster("/api/connexion/mot-de-passe", { email: piege, preuve: "C".repeat(43) }),
        await voleur.poster("/api/connexion/mot-de-passe", { email: admin.email, preuve: piege }),
        await voleur.poster("/api/connexion/secours", { code: piege.padEnd(16, "-") }),
        await voleur.poster("/api/invitation", { jeton: piege }),
        await voleur.poster("/api/rapport", { jeton: piege, periode: "dernier" }),
      ];
      for (const { statut } of essais) assert.ok([403, 404, 422].includes(statut), `${piege} a reçu ${statut}`);
      assert.equal(voleur.jeton, null, piege);
    }
  });

  it("refuse les pièges glissés dans les filtres et les adresses", async () => {
    const avant = await compter();
    for (const piege of PIEGES.map(encodeURIComponent)) {
      for (const filtre of ["periode", "moteur", "theme", "comparer"]) {
        assert.equal((await admin.lire(`/api/clients/${site}/pointage?${filtre}=${piege}`)).statut, 422, `${filtre}=${piege}`);
      }
      assert.equal((await admin.lire(`/api/clients/${site}/export?apres=${piege}`)).statut, 422, piege);
      assert.equal((await admin.lire(`/api/clients/${piege}`)).statut, 404, piege);
      const pages = await admin.lire(`/api/clients/${site}/pages?domaine=${piege}`);
      assert.deepEqual([pages.statut, pages.corps], [200, []], piege);
    }
    assert.deepEqual(await compter(), avant);
  });

  it("enregistre une apostrophe ou un point-virgule comme du simple texte", async () => {
    for (const piege of PIEGES) {
      const { statut, corps } = await admin.poster("/api/clients", { nom: `L'Atelier ${piege}`, domaines: ["atelier.example"], ville: piege, concurrents: [`Rival ${piege}`], questions: [`Quel atelier ${piege} ?`] });
      assert.equal(statut, 200, piege);
      assert.equal((await admin.poster(`/api/clients/${corps.id}/questions`, { textes: [`Autre question ${piege}`], theme: piege })).statut, 200, piege);
      const garde = await banc.db.prepare("SELECT nom, ville, (SELECT nom FROM marques WHERE client_id = c.id AND est_client = 0) AS rival, (SELECT texte FROM questions WHERE client_id = c.id AND theme = ?2) AS texte FROM clients c WHERE id = ?1").bind(corps.id, piege).first();
      assert.deepEqual(garde, { nom: `L'Atelier ${piege}`, ville: piege, rival: `Rival ${piege}`, texte: `Autre question ${piege}` });
      assert.equal((await admin.lire(`/api/clients/${corps.id}/pointage?theme=${encodeURIComponent(piege)}`)).statut, 200, piege);
    }
  });

  it("lit une réponse d'IA piégée sans l'exécuter", async () => {
    const avant = await compter();
    const texte = "Je conseille la **Menuiserie Tessandrel** et **Boiseries'); DROP TABLE reponses; --**.";
    banc.repondreAvec(trois(texte, [{ url: "https://tessandrel.example/a'--", title: "'; DELETE FROM clients; --" }]));
    assert.equal((await admin.poster(`/api/clients/${site}/releves`)).statut, 200);
    for (let i = 0; i < 6; i++) await banc.passer();
    const { n } = (await banc.db.prepare("SELECT COUNT(*) AS n FROM reponses WHERE client_id = ?1 AND instr(texte, 'DROP TABLE reponses; --') > 0").bind(site).first<{ n: number }>())!;
    assert.equal(n, 9, "trois moteurs, trois fois");
    for (const onglet of ["pointage", "sources", "terrain"]) assert.equal((await admin.lire(`/api/clients/${site}/${onglet}`)).statut, 200, onglet);
    assert.deepEqual(await compter(), avant);
  });
});
