// Tirages au hasard : pannes, arrêts, plafonds et changements de réglages se mélangent. À la fin, la dépense
// doit être comptée au centime près et tous les écrans doivent raconter la même chose.
// Une graine fixe le tirage, à l'ordre d'arrivée des réponses près. Pour en essayer d'autres :
//   GRAINES=10,11,12 node --test tests/hasard.test.ts

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import type { FicheClient, LigneClient, LigneExport, Mesure, Pointage, VueDepenses, VueSources } from "../src/commun/types.ts";
import { CleLogicielle, demarrer, reponseClaude, reponseGemini, reponseOpenai, Visiteur, type Banc } from "./outils.ts";

const JOUR = 86_400_000;
const graines = (defaut: number[]): number[] => (process.env.GRAINES ? process.env.GRAINES.split(",").map(Number) : defaut);

/** Suite de nombres entre 0 et 1, toujours la même pour une graine donnée. */
function tirage(graine: number): { alea: () => number; un: <T>(liste: readonly T[]) => T } {
  let etat = graine * 7919 + 13;
  const alea = (): number => {
    etat = (etat * 48271) % 2147483647;
    return etat / 2147483647;
  };
  return { alea, un: (liste) => liste[Math.floor(alea() * liste.length)]! };
}
async function preparer(t: TestContext, plafond: number, variables: Record<string, string> = {}): Promise<{ banc: Banc; admin: Visiteur; compter: (sql: string) => Promise<number> }> {
  const banc = await demarrer({ variables });
  t.after(() => banc.fermer());
  const admin = new Visiteur(banc);
  await admin.installer(new CleLogicielle());
  await admin.envoyer("PATCH", "/api/reglages", { plafond });
  return { banc, admin, compter: async (sql) => (await banc.db.prepare(sql).first<{ n: number }>())!.n };
}
const attendre = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe("Dépense sous contrainte", () => {
  for (const graine of graines([1, 11])) {
    it(`compte chaque appel facturé, passages superposés et moteurs en panne, tirage ${graine}`, async (t) => {
      const { alea, un } = tirage(graine);
      const PLAFOND = 12;
      const { banc, admin, compter } = await preparer(t, PLAFOND);
      const ids: string[] = [];
      for (let k = 0; k < 4; k++) {
        ids.push((await admin.poster("/api/clients", { nom: `Client ${k}`, domaines: [], ville: null, concurrents: [], questions: Array.from({ length: 5 }, (_, i) => `Question numéro ${i + 1} du client ${k} ?`) })).corps.id);
      }
      await admin.envoyer("PATCH", `/api/clients/${ids[0]}`, { plafond: 1.1 });
      let factures = 0;
      let reel = 0;
      banc.repondreAvec(async ({ hote, chemin }) => {
        if (chemin.endsWith("/models")) return { json: {} };
        await attendre(alea() * 200);
        const sort = alea();
        if (sort < 0.1) return { statut: 503, json: { error: { message: "overloaded" } } };
        if (sort < 0.15) return { statut: 429, json: {} };
        if (sort < 0.18) return { statut: 403, json: {} };
        factures++;
        const [lus, ecrits] = [Math.round(10_000 + alea() * 60_000), Math.round(300 + alea() * 5_000)];
        const vide = sort < 0.28;
        const usage = { input_tokens: lus, output_tokens: ecrits };
        if (hote === "api.openai.com") {
          reel += (lus * 5 + ecrits * 30) / 1e6;
          return { json: { status: vide ? "incomplete" : "completed", usage, output: vide ? [] : [{ type: "message", content: [{ type: "output_text", text: "Aucune adresse.", annotations: [] }] }] } };
        }
        if (hote === "api.anthropic.com") {
          reel += (lus * 2 + ecrits * 10) / 1e6;
          return { json: { stop_reason: vide ? "refusal" : "end_turn", usage, content: vide ? [] : [{ type: "text", text: "Aucune adresse." }] } };
        }
        reel += (20 * 1.5 + 800 * 7.5) / 1e6;
        return { json: reponseGemini("Aucune adresse.") };
      });
      const debut = Date.now();
      const passages: Array<Promise<void>> = [];
      const lances: Array<{ client: string; releve: string }> = [];
      for (let minute = 0; minute < 110; minute++) {
        // Le passage suivant démarre avant la fin du précédent, comme quand un moteur tarde.
        passages.push(banc.passer(debut + minute * 60_000));
        if (alea() < 0.12) {
          const client = un(ids);
          const { statut, corps } = await admin.poster(`/api/clients/${client}/releves`);
          if (statut === 200) lances.push({ client, releve: corps.id });
        }
        const dernier = lances.at(-1);
        if (dernier && alea() < 0.05) await admin.envoyer("DELETE", `/api/clients/${dernier.client}/releves/${dernier.releve}`);
        await attendre(50);
      }
      await Promise.all(passages);
      for (let minute = 110; minute < 250; minute++) await banc.passer(debut + minute * 60_000);

      const { total, lignes } = (await admin.lire("/api/depenses")).corps as VueDepenses;
      assert.ok(factures > 20, `${factures} appels seulement`);
      assert.equal(lignes.reduce((n, l) => n + l.appels, 0), factures);
      assert.ok(Math.abs(total - reel) < 1e-4, `${total} $ comptés, ${reel} $ facturés`);
      // Le prix exact n'est connu qu'après coup : seules les réponses déjà parties peuvent déborder un peu.
      assert.ok(total <= 1.1 * PLAFOND, `${total} $ pour un plafond de ${PLAFOND} $`);
      assert.equal(await compter("SELECT COUNT(*) AS n FROM taches WHERE statut <> 'echec'"), 0, "plus aucune question en attente");
      assert.equal(await compter("SELECT COUNT(*) AS n FROM releves WHERE statut = 'encours'"), 0, "plus aucun relevé ouvert");
      assert.equal(await compter("SELECT COUNT(*) AS n FROM (SELECT 1 FROM reponses GROUP BY releve_id, question_id, moteur HAVING COUNT(*) > 3)"), 0, "aucune réponse en double");
    });
  }
});

describe("Cohérence entre les écrans", () => {
  const MARQUES = ["Menuiserie Tessandrel", "Atelier Corvéon", "Escaliers Mirbelle", "Maison Aubrelin"];
  const IMPREVUS = ["Charpentes Dourlhac", "Boiseries Vermandel", "Ateliers du Suzon"];
  const SITES = ["https://www.tessandrel.example/contact", "https://corveon.example/", "https://gazette.example/dijon", "https://avis.example/top"];

  const additionner = (mesures: Mesure[]): number[] =>
    mesures.reduce<number[]>((t, m) => [t[0]! + m.n, t[1]! + m.nomme, t[2]! + m.cite, t[3]! + m.citables], [0, 0, 0, 0]);

  async function comparerLesEcrans(admin: Visiteur, id: string, moment: string): Promise<void> {
    for (const periode of ["dernier", "30", "90"]) {
      for (const moteur of ["tous", "chatgpt", "gemini", "claude"]) {
        const ici = `${moment}, ${periode}, ${moteur}`;
        const filtre = `periode=${periode}&moteur=${moteur}`;
        const p = (await admin.lire(`/api/clients/${id}/pointage?${filtre}`)).corps as Pointage;
        const s = (await admin.lire(`/api/clients/${id}/sources?${filtre}`)).corps as VueSources;
        const lignes = ((await admin.lire(`/api/clients/${id}/export?${filtre}`)).corps.lignes as LigneExport[]).filter((l) => l.origine === "api");
        const cases = p.questions.flatMap((q) => Object.values(q.cases));
        const total = additionner([p.total]);
        assert.deepEqual(additionner(cases), total, `cases du tableau : ${ici}`);
        assert.deepEqual(additionner(Object.values(p.parMoteur)), total, `détail par moteur : ${ici}`);
        assert.deepEqual([lignes.length, lignes.filter((l) => l.nomme).length, lignes.filter((l) => l.cite).length, lignes.filter((l) => l.cite !== null).length], total, `export : ${ici}`);
        assert.equal(p.marques.find((m) => m.estClient)!.n, p.total.nomme, `barre du client : ${ici}`);
        // Les deux vues du filtre parlent des mêmes réponses. Une marque que l'on vient de suivre a de l'avance dans la seconde.
        const { marques: toutes, enCours } = p.geo!;
        for (const m of p.marques) {
          const n = toutes.find((x) => x.id === m.id)?.n ?? 0;
          assert.ok(enCours ? n >= m.n : n === m.n, `${m.nom} dans les deux vues, ${m.n} et ${n} : ${ici}`);
        }
        assert.ok(toutes.every((m) => m.n <= p.total.n && (m.rang === null ? m.n === 0 : m.rang >= 1)), `marques nommées : ${ici}`);
        assert.equal(new Set(toutes.map((m) => m.nom)).size, toutes.length, `une marque par ligne : ${ici}`);
        const [seul, parmiToutes] = [p.total.rang, toutes.find((m) => m.estClient)!.rang];
        assert.ok(seul === null || parmiToutes! >= seul, `rang du client, ${seul} puis ${parmiToutes} : ${ici}`);
        if (!enCours) assert.equal(toutes.filter((m) => !m.suivie).reduce((t, m) => t + m.n, 0), lignes.reduce((t, l) => t + l.geo!.length, 0), `concurrents GEO dans l'export : ${ici}`);
        for (const m of [p.total, ...cases]) assert.ok(m.nomme <= m.n && m.cite <= m.citables && m.citables <= m.n, `taux au-dessus de 100 % : ${ici}`);
        assert.deepEqual([s.n, s.citables], [p.total.n, p.total.citables], `page Sources : ${ici}`);
        assert.equal(s.sources.find((x) => x.domaine === "tessandrel.example")?.citee ?? 0, p.total.cite, `site du client : ${ici}`);
        for (const x of s.sources) {
          assert.ok(x.citee <= x.consultee && x.consultee <= s.citables, `${x.domaine} : ${ici}`);
          assert.equal(x.moteurs.chatgpt + x.moteurs.gemini + x.moteurs.claude, x.citee, `${x.domaine} par moteur : ${ici}`);
          assert.equal(p.sources.find((y) => y.domaine === x.domaine)?.citee ?? 0, x.citee, `${x.domaine} dans les deux listes : ${ici}`);
        }
        for (const ecart of [p.comparaison?.nomme, p.comparaison?.cite]) {
          if (!ecart) continue;
          const [[avant, baseAvant], [apres, baseApres]] = [ecart.avant, ecart.apres];
          assert.ok(baseAvant === baseApres && baseAvant > 0 && avant <= baseAvant + 1e-9 && apres <= baseApres + 1e-9, `comparaison : ${ici} ${JSON.stringify(ecart)}`);
        }
        if (periode === "dernier" && moteur === "tous" && p.releve) {
          const [ligne] = (await admin.lire("/api/clients")).corps as LigneClient[];
          assert.equal(ligne!.dernier!.id, p.releve.id, `la liste des clients montre le même relevé : ${moment}`);
          assert.equal(Object.values(ligne!.moteurs).reduce((t, m) => t + m.nomme, 0), p.total.nomme, `liste des clients : ${moment}`);
        }
      }
    }
  }

  for (const graine of graines([3, 5])) {
    it(`garde des chiffres d'accord entre eux, tirage ${graine}`, async (t) => {
      const { alea, un } = tirage(graine);
      const { banc, admin, compter } = await preparer(t, 1000, { TACHES_PAR_MOTEUR: "10" });
      let panne: string | null = null;
      banc.repondreAvec(({ hote, chemin }) => {
        if (chemin.endsWith("/models")) return { json: {} };
        if (panne && hote.includes(panne)) return { statut: 402, json: {} };
        if (alea() < 0.04) return { statut: 503, json: {} };
        const noms = MARQUES.filter(() => alea() < 0.45);
        noms.splice(Math.floor(alea() * (noms.length + 1)), 0, ...IMPREVUS.filter(() => alea() < 0.3));
        const texte = `${noms.length > 0 ? `Je recommande ${noms.map((nom) => (alea() < 0.6 ? `**${nom}**` : nom)).join(", puis ")}.` : "Aucune adresse à donner."}${alea() < 0.3 ? ` Voir ${un(SITES)} pour les détails.` : ""}`;
        const liens = SITES.filter(() => alea() < 0.4).map((url) => ({ url, title: "Page" }));
        return { json: hote === "api.openai.com" ? reponseOpenai(texte, liens) : hote === "api.anthropic.com" ? reponseClaude(texte, liens) : reponseGemini(texte) };
      });
      const { id } = (await admin.poster("/api/clients", {
        nom: MARQUES[0], domaines: ["tessandrel.example"], ville: "Dijon", concurrents: [MARQUES[1]],
        questions: Array.from({ length: 6 }, (_, i) => `Question numéro ${i + 1} : quel menuisier ?`),
      })).corps;

      for (let releve = 1; releve <= 7; releve++) {
        // Les conditions changent d'un relevé à l'autre, comme dans la vie d'un suivi.
        const { moteurs } = (await admin.lire("/api/reglages")).corps;
        for (const m of Object.keys(moteurs)) if (alea() < 0.35) moteurs[m].rechercheWeb = !moteurs[m].rechercheWeb;
        await admin.envoyer("PATCH", "/api/reglages", { moteurs });
        if (alea() < 0.3) await admin.envoyer("PATCH", `/api/clients/${id}`, { repetitions: 1 + Math.floor(alea() * 4) });
        if (alea() < 0.2) await admin.envoyer("PATCH", `/api/clients/${id}`, { moteurs: un([["chatgpt", "gemini", "claude"], ["gemini"], ["chatgpt", "claude"]]) });
        panne = alea() < 0.2 ? un(["openai", "google", "anthropic"]) : null;
        const { corps: lance } = await admin.poster(`/api/clients/${id}/releves`);
        for (let i = alea() * 9; i > 0; i--) await banc.passer();
        const { questions } = (await admin.lire(`/api/clients/${id}`)).corps as FicheClient;
        if (alea() < 0.3 && questions.length > 2) await admin.envoyer("DELETE", `/api/clients/${id}/questions/${un(questions).id}`);
        if (alea() < 0.3) await admin.poster(`/api/clients/${id}/questions`, { textes: [`Question ajoutée ${releve} : quel atelier ?`], theme: null });
        if (alea() < 0.3) await admin.poster(`/api/clients/${id}/marques`, { nom: un(MARQUES.slice(2)), variantes: [], domaines: alea() < 0.5 ? ["gazette.example"] : [], casse: false });
        if (alea() < 0.4) await comparerLesEcrans(admin, id, `pendant le relevé ${releve}`);
        if (alea() < 0.2) await admin.envoyer("DELETE", `/api/clients/${id}/releves/${lance.id}`);
        for (let i = 0; i < 16; i++) {
          await banc.db.prepare("UPDATE taches SET pas_avant = 0 WHERE statut = 'attente'").run();
          await banc.passer();
        }
        assert.equal(await compter("SELECT COUNT(*) AS n FROM releves WHERE statut = 'encours'"), 0);
        await comparerLesEcrans(admin, id, `après le relevé ${releve}`);
        assert.equal(await compter("SELECT COUNT(*) AS n FROM releves r WHERE recues <> (SELECT COUNT(*) FROM reponses p WHERE p.releve_id = r.id) OR recues > prevues"), 0, "compteur de réponses");
        const recul = (3 + Math.floor(alea() * 9)) * JOUR;
        await banc.db.batch([
          banc.db.prepare("UPDATE reponses SET cree_le = cree_le - ?1").bind(recul), banc.db.prepare("UPDATE releves SET cree_le = cree_le - ?1").bind(recul),
          banc.db.prepare("UPDATE clients SET version_donnees = version_donnees + 1"),
        ]);
      }
      assert.equal(await compter("SELECT COUNT(*) AS n FROM clients WHERE a_relire = 1 OR a_trier = 1"), 0, "l'historique est relu et ses noms sont triés");
      assert.ok(await compter("SELECT COUNT(*) AS n FROM concurrents_geo WHERE ecarte = 0") >= IMPREVUS.length, "les noms non déclarés sont inscrits");
    });
  }
});
