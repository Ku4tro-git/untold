// La connexion à Google et l'onglet Performance.

import { croiser, DUREES, fenetre, fenetreJusqua, type PageCitee } from "../../commun/performance.ts";
import type { LectureGa4, LectureGsc, LienGoogle, ProprietesGoogle, VueGoogle, VuePerformance } from "../../commun/types.ts";
import { adresseAccord, clesGoogle, conclureAccord, ErreurGoogle, lesDeux, lireGa4, lireGsc, listerProprietes, ouvrirAcces, PROPRIETE_GA4, revoquer, SITE_GSC, souciDe } from "../google.ts";
import { introuvable, Refus } from "../refus.ts";
import { ADMIN, AGENCE, route, TOUS, type Contexte, type Route } from "../routeur.ts";
import { nullable, objet, puis, texte } from "../valider.ts";

const JOUR = 86_400_000;
/** Google met ses chiffres à jour une à deux fois par jour. */
const FRAICHEUR = JOUR / 2;

type Connexion = { jeton: string; par: string; gsc: number; ga4: number; cree_le: number; rompue_le: number | null };
const lireConnexion = (db: D1Database): Promise<Connexion | null> => db.prepare("SELECT jeton, par, gsc, ga4, cree_le, rompue_le FROM google_connexion WHERE id = 1").first<Connexion>();

/** Ouvre l'accès et note un jeton que Google ne reconnaît plus, sauf si le compte vient d'être relié à nouveau. */
async function ouvrir(c: Contexte, connexion: Connexion): Promise<string> {
  try {
    return await ouvrirAcces(c.env, connexion.jeton);
  } catch (erreur) {
    if (erreur instanceof ErreurGoogle && erreur.code === "rompue") {
      await c.db.prepare("UPDATE google_connexion SET rompue_le = ?1 WHERE id = 1 AND jeton = ?2 AND rompue_le IS NULL").bind(c.maintenant, connexion.jeton).run();
    }
    throw erreur;
  }
}

const RIEN: ProprietesGoogle = { gsc: [], ga4: [], soucis: {} };
async function proprietes(c: Contexte): Promise<ProprietesGoogle> {
  const connexion = await lireConnexion(c.db);
  if (!connexion) return RIEN;
  try {
    return await listerProprietes(await ouvrir(c, connexion), { gsc: connexion.gsc === 1, ga4: connexion.ga4 === 1 });
  } catch (erreur) {
    const souci = souciDe(erreur);
    return { ...RIEN, soucis: { gsc: souci, ga4: souci } };
  }
}

type LigneLien = { nom: string; gsc_site: string | null; ga4_propriete: string | null; ga4_nom: string | null };
const versLien = (l: LigneLien): LienGoogle => ({ gsc: l.gsc_site, ga4: l.ga4_propriete ? { id: l.ga4_propriete, nom: l.ga4_nom ?? "" } : null });

/** Les pages du site que les réponses suivies citent depuis ce jour, avec le nombre de réponses par moteur. */
async function pagesCitees(db: D1Database, clientId: string, depuis: number): Promise<PageCitee[]> {
  const { results } = await db.prepare(
    `SELECT json_extract(s.value, '$.u') AS url, p.moteur, COUNT(DISTINCT p.id) AS n
     FROM reponses p, json_each(p.sources) s
     WHERE p.client_id = ?1 AND p.cree_le >= ?2 AND p.origine = 'api' AND p.cite = 1 AND json_extract(s.value, '$.c') = 1
       AND json_extract(s.value, '$.m') = (SELECT id FROM marques WHERE client_id = ?1 AND est_client = 1)
     GROUP BY 1, 2 ORDER BY n DESC LIMIT 400`,
  ).bind(clientId, depuis).all<PageCitee>();
  return results;
}

type Gardee = { source: "gsc" | "ga4"; contenu: string; lu_le: number };

async function performance(c: Contexte): Promise<VuePerformance> {
  const id = c.param("clientId");
  const jours = puis(texte(1, 3), (v) => DUREES.find((d) => String(d) === v) ?? null, "28 ou 84 jours")(c.url.searchParams.get("jours") ?? "28", "Période");
  const f = fenetre(jours, c.maintenant);
  const [sites, connexions, gardees] = await c.db.batch([
    c.db.prepare("SELECT c.nom, l.gsc_site, l.ga4_propriete, l.ga4_nom FROM clients c LEFT JOIN google_liens l ON l.client_id = c.id WHERE c.id = ?1").bind(id),
    c.db.prepare("SELECT jeton, par, gsc, ga4, cree_le, rompue_le FROM google_connexion WHERE id = 1"),
    c.db.prepare("SELECT source, contenu, lu_le FROM google_vues WHERE client_id = ?1 AND jours = ?2").bind(id, jours),
  ]);
  const site = sites!.results[0] as LigneLien | undefined;
  if (!site) throw introuvable();
  const lien = versLien(site);
  const connexion = connexions!.results[0] as Connexion | undefined;
  const vide: VuePerformance = { reliee: connexion !== undefined, lien, jours, ...f, gsc: null, ga4: null, lu: null, soucis: {}, pages: [] };
  if (!connexion || (!lien.gsc && !lien.ga4)) return vide;

  const garde = (source: Gardee["source"]): Gardee | undefined => (gardees!.results as Gardee[]).find((g) => g.source === source);
  const perimee = (source: Gardee["source"]): boolean => c.maintenant - (garde(source)?.lu_le ?? 0) > FRAICHEUR;
  const voulues = { gsc: lien.gsc !== null && perimee("gsc"), ga4: lien.ga4 !== null && perimee("ga4") };
  let soucis: VuePerformance["soucis"] = {};
  let neuves: { gsc: LectureGsc | null; ga4: LectureGa4 | null } = { gsc: null, ga4: null };
  if (voulues.gsc || voulues.ga4) {
    try {
      const acces = await ouvrir(c, connexion);
      const lues = await lesDeux(voulues.gsc ? lireGsc(acces, lien.gsc!, f) : null, voulues.ga4 ? lireGa4(acces, lien.ga4!.id, f) : null);
      soucis = lues.soucis;
      neuves = lues;
      const ecritures = (["gsc", "ga4"] as const).filter((s) => neuves[s]).map((s) => c.db.prepare(
        // La propriété a pu changer pendant la lecture : ses chiffres ne doivent pas remplacer ceux de la nouvelle.
        `INSERT INTO google_vues (client_id, source, jours, contenu, lu_le) SELECT client_id, ?2, ?3, ?4, ?5 FROM google_liens WHERE client_id = ?1 AND ${s === "gsc" ? "gsc_site" : "ga4_propriete"} = ?6
         ON CONFLICT (client_id, source, jours) DO UPDATE SET contenu = excluded.contenu, lu_le = excluded.lu_le`,
      ).bind(id, s, jours, JSON.stringify(neuves[s]), c.maintenant, s === "gsc" ? lien.gsc : lien.ga4!.id));
      if (ecritures.length > 0) await c.db.batch(ecritures);
    } catch (erreur) {
      const souci = souciDe(erreur);
      soucis = { ...(voulues.gsc && { gsc: souci }), ...(voulues.ga4 && { ga4: souci }) };
    }
  }
  const relire = <T>(source: Gardee["source"]): T | null => (garde(source) ? (JSON.parse(garde(source)!.contenu) as T) : null);
  const gsc = lien.gsc ? (neuves.gsc ?? relire<LectureGsc>("gsc")) : null;
  const ga4 = lien.ga4 ? (neuves.ga4 ?? relire<LectureGa4>("ga4")) : null;
  const dates = (["gsc", "ga4"] as const).flatMap((s) => (neuves[s] ? [c.maintenant] : lien[s] && garde(s) ? [garde(s)!.lu_le] : []));
  // Une lecture gardée porte ses propres dates, qui peuvent retarder sur celles du jour.
  const dernier = (ga4 ?? gsc)?.jours.at(-1)?.[0];
  const lue = dernier ? fenetreJusqua(jours, dernier) : f;
  return {
    ...vide, ...lue, gsc, ga4, soucis, lu: dates.length > 0 ? Math.min(...dates) : null,
    pages: croiser(await pagesCitees(c.db, id, Date.parse(lue.du)), gsc, ga4),
  };
}

export const routesGoogle: Route[] = [
  route("GET", "/api/google", {
    acces: AGENCE,
    async agir({ env, db, page }): Promise<VueGoogle> {
      const l = await lireConnexion(db);
      return {
        configuree: clesGoogle(env) !== null, retour: page.href,
        connexion: l && { par: l.par, le: l.cree_le, gsc: l.gsc === 1, ga4: l.ga4 === 1, rompue: l.rompue_le !== null },
      };
    },
  }),
  // L'accord se demande avec une identité confirmée. L'état signé en est la preuve au retour de Google.
  route("POST", "/api/google/accord", {
    acces: ADMIN, confirmation: true, sensible: true,
    agir: async ({ env, page, session, maintenant }) => ({ adresse: await adresseAccord(env, page.href, session.id, maintenant) }),
  }),
  route("POST", "/api/google/retour", {
    acces: ADMIN, sensible: true,
    corps: objet({ code: { nom: "Code", lire: texte(4, 2000) }, etat: { nom: "État", lire: texte(20, 200) } }),
    async agir({ env, db, page, corps, session, maintenant, journal }) {
      let accord;
      try {
        accord = await conclureAccord(env, page.href, session.id, corps, maintenant);
      } catch (erreur) {
        if (!(erreur instanceof ErreurGoogle)) throw erreur;
        const configuration = souciDe(erreur) === "configuration";
        throw new Refus(409, "google", configuration ? "Google refuse les secrets de l'application. Vérifiez GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET chez Cloudflare." : "Google n'a pas confirmé l'accord. Reliez le compte à nouveau.");
      }
      await db.batch([
        db.prepare(
          `INSERT INTO google_connexion (id, jeton, par, gsc, ga4, cree_le) VALUES (1, ?1, ?2, ?3, ?4, ?5)
           ON CONFLICT (id) DO UPDATE SET jeton = excluded.jeton, par = excluded.par, gsc = excluded.gsc, ga4 = excluded.ga4, cree_le = excluded.cree_le, rompue_le = NULL`,
        ).bind(accord.jeton, session.nom, accord.gsc ? 1 : 0, accord.ga4 ? 1 : 0, maintenant),
        await journal("google_relie"),
      ]);
      return { gsc: accord.gsc, ga4: accord.ga4 };
    },
  }),
  route("DELETE", "/api/google", {
    acces: ADMIN, confirmation: true,
    async agir({ env, db, journal }) {
      const connexion = await lireConnexion(db);
      if (!connexion) throw introuvable();
      await db.batch([
        db.prepare("DELETE FROM google_connexion"), db.prepare("DELETE FROM google_vues"), db.prepare("DELETE FROM google_liens"), await journal("google_retire"),
      ]);
      return { revoque: await revoquer(env, connexion.jeton) };
    },
  }),
  route("GET", "/api/google/proprietes", { acces: AGENCE, agir: proprietes }),

  route("POST", "/api/clients/:clientId/google", {
    acces: AGENCE,
    corps: objet({
      gsc: { nom: "Propriété Search Console", lire: nullable(puis(texte(4, 320), (v) => (SITE_GSC.test(v) ? v : null), "propriété non reconnue")) },
      ga4: { nom: "Propriété Analytics", lire: nullable(puis(texte(12, 40), (v) => (PROPRIETE_GA4.test(v) ? v : null), "propriété non reconnue")) },
    }),
    async agir(c) {
      const { db, corps, maintenant, journal } = c;
      const id = c.param("clientId");
      const avant = await db.prepare("SELECT c.nom, l.gsc_site, l.ga4_propriete, l.ga4_nom FROM clients c LEFT JOIN google_liens l ON l.client_id = c.id WHERE c.id = ?1").bind(id).first<LigneLien>();
      if (!avant) throw introuvable();
      if (!corps.gsc && !corps.ga4) {
        await db.batch([db.prepare("DELETE FROM google_vues WHERE client_id = ?1").bind(id), db.prepare("DELETE FROM google_liens WHERE client_id = ?1").bind(id), await journal("google_site_delie", avant.nom)]);
        return;
      }
      // Seules les propriétés que le compte relié peut lire sont admises. Une propriété déjà choisie passe même si Google ne répond pas.
      const permises = await proprietes(c);
      const ga4 = permises.ga4.find((p) => p.id === corps.ga4);
      const inconnue = (corps.gsc && corps.gsc !== avant.gsc_site && !permises.gsc.includes(corps.gsc)) || (corps.ga4 && corps.ga4 !== avant.ga4_propriete && !ga4);
      if (inconnue) throw new Refus(422, "saisie", "Le compte Google relié n'a pas accès à cette propriété.");
      await db.batch([
        db.prepare("DELETE FROM google_vues WHERE client_id = ?1").bind(id),
        db.prepare(
          `INSERT INTO google_liens (client_id, gsc_site, ga4_propriete, ga4_nom, modifie_le) VALUES (?1, ?2, ?3, ?4, ?5)
           ON CONFLICT (client_id) DO UPDATE SET gsc_site = excluded.gsc_site, ga4_propriete = excluded.ga4_propriete, ga4_nom = excluded.ga4_nom, modifie_le = excluded.modifie_le`,
        ).bind(id, corps.gsc, corps.ga4, corps.ga4 ? (ga4?.nom ?? avant.ga4_nom) : null, maintenant),
        await journal("google_site_relie", avant.nom),
      ]);
    },
  }),
  route("GET", "/api/clients/:clientId/performance", { acces: TOUS, agir: performance }),
];
