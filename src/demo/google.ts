// Search Console et Analytics imaginaires : mêmes formes que les vraies réponses de Google, chiffres inventés.

import type { Appel, FauxMoteur } from "../../tests/outils.ts";
import { CLIENTS, hasard, pageDuTheme, type ClientFictif } from "./scenario.ts";

const JOUR = 86_400_000;
export const PORTEES = "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly";
/** Chaque site a sa propriété Search Console et sa propriété Analytics. */
export const PROPRIETES = CLIENTS.map((c, i) => ({ client: c, gsc: `sc-domain:${c.domaine}`, ga4: `properties/${310_000_000 + i * 7919}` }));
type Poids = ReadonlyArray<readonly [source: string, poids: number]>;
const SOURCES: Poids = [["chatgpt.com", 1], ["perplexity.ai", 0.24], ["gemini.google.com", 0.16], ["claude.ai", 0.13], ["copilot.microsoft.com", 0.08]];

const jours = (du: string, au: string): string[] => {
  const liste: string[] = [];
  for (let t = Date.parse(du); t <= Date.parse(au); t += JOUR) liste.push(new Date(t).toISOString().slice(0, 10));
  return liste;
};
/** Monte lentement jusqu'à aujourd'hui, baisse le week-end. */
const intensite = (jour: string): number => Math.max(0.15, 1 - (Date.now() - Date.parse(jour)) / JOUR / 220) * ([0, 6].includes(new Date(jour).getUTCDay()) ? 0.45 : 1);
const tirer = (cle: string, moyenne: number): number => Math.max(0, Math.round(moyenne * (0.5 + hasard(cle)())));

/** Les pages de chaque thème, puis deux pages que les questions suivies ne font jamais citer. */
const pagesDe = (c: ClientFictif): Array<[chemin: string, poids: number]> => [
  ...[...new Set(c.questions.map(([, theme]) => theme))].map((theme, i): [string, number] => [`/${pageDuTheme(theme)}`, [0.34, 0.2, 0, 0.08][i] ?? 0.04]),
  ["/", 0.26], ["/conseils/prix-et-delais", 0.14],
];

function searchConsole(c: ClientFictif, corps: Record<string, unknown>): unknown {
  const periode = jours(String(corps.startDate), String(corps.endDate));
  if (corps.scope !== "generativeAi") return { rows: [{ clicks: periode.reduce((t, j) => t + tirer(`${c.nom}|${j}|recherche`, 34 * intensite(j)), 0), impressions: 9000, ctr: 0.04, position: 12 }] };
  const parJour = periode.map((j) => ({ keys: [j], impressions: tirer(`${c.nom}|${j}|ia`, 62 * intensite(j)), clicks: tirer(`${c.nom}|${j}|clics`, 1.6 * intensite(j)) }));
  if ((corps.dimensions as string[])[0] === "date") return { rows: parJour };
  const total = parJour.reduce((t, l) => t + l.impressions, 0);
  return { rows: pagesDe(c).map(([chemin], i) => ({ keys: [`https://www.${c.domaine}${chemin}`], impressions: Math.round(total * ([0.31, 0.12, 0.22, 0.05][i] ?? 0.15)), clicks: Math.round(total * 0.004 * (i + 1)) })).sort((a, b) => b.impressions - a.impressions) };
}

type Demande = { dateRanges: Array<{ startDate: string; endDate: string }>; dimensions?: Array<{ name: string }> };
function analytics(c: ClientFictif, corps: Record<string, unknown>): unknown {
  const ligne = (d: string[], m: number[]) => ({ dimensionValues: d.map((value) => ({ value })), metricValues: m.map((v) => ({ value: String(v) })) });
  const visites = (j: string, [source, poids]: Poids[number]): number => tirer(`${c.nom}|${j}|${source}`, 7 * poids * intensite(j));
  const conversions = (j: string, source: Poids[number]): number => (hasard(`${c.nom}|${j}|${source[0]}|conversion`)() < 0.05 * visites(j, source) ? 1 : 0);
  const reports = (corps.requests as Demande[]).map(({ dateRanges: [plage], dimensions = [] }) => {
    const periode = jours(plage!.startDate, plage!.endDate);
    const total = periode.reduce((t, j) => t + SOURCES.reduce((s, source) => s + visites(j, source), 0), 0);
    const converties = periode.reduce((t, j) => t + SOURCES.reduce((s, source) => s + conversions(j, source), 0), 0);
    switch (dimensions.map((d) => d.name).join()) {
      case "date,sessionSource":
        return periode.flatMap((j) => SOURCES.map((source) => ({ n: visites(j, source), k: conversions(j, source), d: [j.replaceAll("-", ""), source[0]] })).filter(({ n }) => n > 0)
          .map(({ n, k, d }) => ligne(d, [n, Math.round(n * 0.72), k, 0])));
      case "hostName,landingPage":
        return [...pagesDe(c).filter(([, poids]) => poids > 0).map(([chemin, poids]) => { const n = Math.round(total * poids); return ligne([`www.${c.domaine}`, chemin], [n, Math.round(n * 0.7), Math.round(converties * poids), 0]); }), ligne(["(not set)", "(not set)"], [2, 0, 0, 0])];
      case "eventName":
        return [ligne(["demande_devis"], [Math.ceil(converties * 0.68)]), ligne(["appel_telephone"], [Math.floor(converties * 0.32)])];
      default: {
        const n = periode.reduce((t, j) => t + tirer(`${c.nom}|${j}|site`, 118 * intensite(j)), 0);
        return [ligne([], [n, Math.round(n * 0.55), Math.round(n * 0.021), 0])];
      }
    }
  }).map((rows) => ({ rows, rowCount: rows.length, metadata: { currencyCode: "EUR" } }));
  return { reports };
}

export const googleFictif = (({ hote, chemin, corps }: Appel) => {
  if (hote === "oauth2.googleapis.com") return { json: chemin === "/revoke" ? {} : { access_token: "acces-fictif", expires_in: 3599, scope: PORTEES, token_type: "Bearer", ...(corps.grant_type === "authorization_code" && { refresh_token: "1//jeton-durable-fictif" }) } };
  if (hote === "analyticsadmin.googleapis.com") return { json: { accountSummaries: [{ account: "accounts/1", displayName: "Agence Lisière", propertySummaries: PROPRIETES.map((p) => ({ property: p.ga4, displayName: `${p.client.nom}, GA4` })) }] } };
  if (chemin === "/webmasters/v3/sites") return { json: { siteEntry: PROPRIETES.map((p) => ({ siteUrl: p.gsc, permissionLevel: "siteFullUser" })) } };
  const site = PROPRIETES.find((p) => chemin.includes(encodeURIComponent(p.gsc)) || chemin.startsWith(`/v1beta/${p.ga4}:`));
  if (!site) return { statut: 403, json: { error: { code: 403, message: "User does not have sufficient permissions" } } };
  return { json: hote === "www.googleapis.com" ? searchConsole(site.client, corps) : analytics(site.client, corps) };
}) satisfies FauxMoteur;
