// Ce que les IA apportent au site : visites, conversions, affichages dans l'IA de Google, et les pages qu'elles reprennent.

import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { MOTEURS } from "../../commun/moteurs.ts";
import { dansFiltre, DUREES, moteursDe, PAGES_MAX, parSemaine, VISITES_POUR_UN_TAUX, type FiltrePages } from "../../commun/performance.ts";
import type { AssistantId, LectureGa4, LectureGsc, Trafic, VuePerformance } from "../../commun/types.ts";
import { useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, Dialogue, useTitre } from "../composants/base.tsx";
import { EnteteSite, useSession } from "../composants/cadre.tsx";
import { Chronologie, type Barre } from "../composants/graphiques.tsx";
import { NomMoteur } from "../composants/moteur.tsx";
import { LienExterne } from "../composants/texte.tsx";
import { useRetenu, useSite } from "../filtres.tsx";
import { clore, compter, dateHeure, decimal, jourCourt, nombre, taux } from "../format.ts";
import { ASSISTANTS, erreurGoogle } from "../textes.ts";
import { RelierSite } from "./google.tsx";

const ecart = (n: number, avant: number, jours: number): string => (n === avant ? `Autant que les ${jours} jours d'avant` : `${n > avant ? "+" : "\u2212"}${nombre(Math.abs(n - avant))} vs les ${jours} jours d'avant`);
const pourCent = ({ visites, conversions }: Trafic): string => decimal((conversions / visites) * 100);
const montant = (n: number, devise: string): string => new Intl.NumberFormat("fr-FR", { style: "currency", currency: devise || "EUR", maximumFractionDigits: 0 }).format(n).replace(/\u202F/g, "\u00A0");
const totalIa = (g: LectureGa4): Trafic => g.assistants.reduce((t, a) => ({ visites: t.visites + a.visites, engagees: t.engagees + a.engagees, conversions: t.conversions + a.conversions, revenu: t.revenu + a.revenu }), { visites: 0, engagees: 0, conversions: 0, revenu: 0 });
const affichages = (g: LectureGsc): { affichages: number; clics: number } => ({ affichages: g.jours.reduce((t, j) => t + j[1], 0), clics: g.jours.reduce((t, j) => t + j[2], 0) });
/** Un jour par colonne sur quatre semaines, une semaine par colonne au-delà. */
const enBarres = (jours: Array<[string, number]>): Barre[] => (jours.length <= 31 ? jours.map(([j, n]) => ({ du: j, au: j, n })) : parSemaine(jours.map(([jour, n]) => ({ jour, n }))).map((s) => ({ du: s.jour, au: s.fin, n: s.n })));

const Mesure = ({ nom, valeur, children }: { nom: string; valeur: string; children: ComponentChildren }) => <div><dt>{nom}</dt><dd>{valeur}</dd><dd class="discret">{children}</dd></div>;

function Chiffres({ v }: { v: VuePerformance }) {
  const ia = v.ga4 && totalIa(v.ga4);
  const reste = v.ga4 && ia ? { ...v.ga4.site, visites: Math.max(0, v.ga4.site.visites - ia.visites), conversions: Math.max(0, v.ga4.site.conversions - ia.conversions) } : null;
  const google = v.gsc && affichages(v.gsc);
  return (
    <dl class="quatre-mesures">
      {ia && <Mesure nom="Visites depuis les IA" valeur={nombre(ia.visites)}>{taux(ia.visites, v.ga4!.site.visites)} des visites du site. {ecart(ia.visites, v.ga4!.avant.visites, v.jours)}</Mesure>}
      {ia && <Mesure nom="Conversions de ces visites" valeur={nombre(ia.conversions)}>{ia.visites < VISITES_POUR_UN_TAUX ? `Moins de ${VISITES_POUR_UN_TAUX} visites, trop peu pour un taux`
        : <>{pourCent(ia)} pour 100 visites{reste!.visites >= VISITES_POUR_UN_TAUX && `, contre ${pourCent(reste!)} pour le reste du site`}</>}</Mesure>}
      {ia && ia.revenu > 0 && <Mesure nom="Revenu de ces visites" valeur={montant(ia.revenu, v.ga4!.devise)}>{taux(ia.revenu, v.ga4!.site.revenu)} du revenu mesuré sur le site</Mesure>}
      {google && <Mesure nom="Affichages dans l'IA de Google" valeur={nombre(google.affichages)}>{v.gsc!.avant ? ecart(google.affichages, v.gsc!.avant.affichages, v.jours) : "Pas de comparaison : Google ne compte que depuis le 18 mai 2026"}</Mesure>}
      {google && <Mesure nom="Clics depuis l'IA de Google" valeur={nombre(google.clics)}>{taux(google.clics, v.gsc!.recherche)} des clics venus de la recherche Google</Mesure>}
    </dl>
  );
}

const NomAssistant = ({ id }: { id: AssistantId }) => { const suivi = MOTEURS.find((m) => m === id); return suivi ? <NomMoteur moteur={suivi} /> : <span>{ASSISTANTS[id]}</span>; };

function Visites({ g, jours }: { g: LectureGa4; jours: number }) {
  const presents = g.assistants.filter((a) => a.visites > 0);
  const plus = Math.max(...presents.map((a) => a.visites), 1);
  const total = presents.reduce((t, a) => t + a.visites, 0);
  const conversions = totalIa(g).conversions;
  if (total === 0) return <section class="bloc"><h2>Visites depuis les IA</h2><p class="discret">Analytics n'a vu aucune visite venue d'un assistant sur ces {jours} jours</p></section>;
  return (
    <section class="bloc">
      <h2>Visites depuis les IA</h2>
      <Chronologie barres={enBarres(g.jours)} titre="Visites depuis les IA" unite={["visite", "visites"]} />
      <ul class="parts assistants">{presents.map((a) => (
        <li key={a.id}>
          <NomAssistant id={a.id} />
          <span class="piste"><span class="faite" style={{ width: `${(a.visites / plus) * 100}%` }} /></span>
          <strong>{nombre(a.visites)}</strong>
          <span class="discret">{compter(a.conversions, "conversion")}</span>
        </li>
      ))}</ul>
      <p class="discret note">{conversions > 0 && g.evenements.length > 0
        ? `Conversions : ${g.evenements.map(([nom, n]) => `${nom} (${nombre(n)})`).join(", ")}. Ce sont les événements clés réglés dans Analytics.`
        : g.site.conversions > 0 ? "Aucune conversion après une visite venue d'une IA. Les conversions sont les événements clés réglés dans Analytics."
          : "Aucune conversion sur tout le site : aucun événement clé n'est sans doute réglé dans Analytics, menu Admin, Events."}</p>
    </section>
  );
}

const FILTRES: ReadonlyArray<readonly [FiltrePages, string, string]> = [
  ["toutes", "Toutes", ""],
  ["sans_visite", "Citées sans visite", "Une réponse suivie cite ces pages, et Analytics ne voit personne en venir. Regardez si la réponse donne une raison de cliquer."],
  ["hors_questions", "Hors de vos questions", "Une IA montre ces pages ou y envoie du monde, et aucune réponse suivie ne les cite. Une question manque sans doute à la fiche."],
];

const Nul = () => <span class="discret">0</span>;
function Pages({ v }: { v: VuePerformance }) {
  const [filtre, setFiltre] = useState<FiltrePages>("toutes");
  const proposes = FILTRES.filter(([f]) => f !== "sans_visite" || v.ga4);
  const visibles = v.pages.filter((p) => dansFiltre(p, filtre, v));
  const aide = FILTRES.find(([f]) => f === filtre)![2];
  return (
    <section class="bloc">
      <header class="sous-entete"><h2>Pages reprises par les IA</h2>
        <div class="choix" role="group" aria-label="Pages affichées">{proposes.map(([f, nom]) => <button key={f} type="button" aria-pressed={filtre === f} onClick={() => setFiltre(f)}>{nom}</button>)}</div></header>
      {aide && <p class="aide">{aide}</p>}
      {visibles.length === 0 ? <p class="discret">{v.pages.length === 0 ? "Aucune page de ce site n'a été reprise sur la période" : "Aucune page dans ce cas"}</p> : (
        <table class="liste sources-liste" style={{ "--colonnes": 1 + (v.gsc ? 1 : 0) + (v.ga4 ? 1 : 0) }}>
          <thead><tr><th scope="col">Page</th><th scope="col" class="droite">Réponses suivies</th>{v.gsc && <th scope="col" class="droite">IA de Google</th>}{v.ga4 && <th scope="col" class="droite">Visites</th>}{v.ga4 && <th scope="col" class="droite grand-ecran">Conversions</th>}</tr></thead>
          <tbody>{visibles.map((p) => (
            <tr key={p.cle}>
              <td class="principal"><LienExterne url={p.url}>{p.cle}</LienExterne>{p.citations > 0 && <span class="moteurs genre">{moteursDe(p).map((m) => <NomMoteur key={m} moteur={m} />)}</span>}</td>
              <td class="droite">{p.citations > 0 ? nombre(p.citations) : <Nul />}</td>
              {v.gsc && <td class="droite">{p.affichages > 0 ? nombre(p.affichages) : <Nul />}<span class="discret sous">{compter(p.clics, "clic")}</span></td>}
              {v.ga4 && <td class="droite">{p.visites > 0 ? nombre(p.visites) : <Nul />}<span class="discret petit-ecran">{compter(p.conversions, "conversion")}</span></td>}
              {v.ga4 && <td class="droite grand-ecran">{p.conversions > 0 ? nombre(p.conversions) : <Nul />}</td>}
            </tr>
          ))}</tbody>
        </table>
      )}
      {v.pages.length >= PAGES_MAX && <p class="discret note">Les {PAGES_MAX} pages les plus reprises</p>}
      <p class="discret note">{clore(`Réponses suivies : celles d'Untold qui citent la page depuis le ${jourCourt(v.du)}`)}{v.gsc && " IA de Google : affichages dans AI Overviews et AI Mode."}{v.ga4 && " Visites : venues d'un assistant et arrivées sur cette page."}</p>
    </section>
  );
}

const NonDits = () => (
  <section class="bloc">
    <h2>Ce que Google ne dit pas</h2>
    <div class="non-dits">
      <p>La question posée avant la visite. Ni ChatGPT, ni Gemini, ni Claude, ni Google ne la transmettent. Seules vos questions suivies montrent dans quelles réponses une page est citée.</p>
      <p>Les citations sans clic chez ChatGPT, Claude ou Gemini. Google ne compte les affichages que pour sa propre recherche, AI Overviews et AI Mode réunis, sans donner la part de chacun.</p>
      <p>Une partie des visites. Un lien ouvert depuis l'application d'un assistant arrive souvent sans origine, et se range dans le trafic direct. Un visiteur qui refuse les cookies peut manquer. Les visites comptées ici sont donc un minimum.</p>
      <p>Les conversions après un clic dans l'IA de Google. Analytics mélange ces visites avec celles de la recherche classique.</p>
    </div>
  </section>
);

export function PagePerformance({ id }: { id: string }) {
  const site = useSite(id);
  const { moi, clients } = useSession();
  const agence = moi.role !== "client";
  const [jours, setJours] = useRetenu<number>(`performance:${id}`, DUREES[0]);
  const [regler, setRegler] = useState(false);
  const ressource = useDonnees<VuePerformance>(`/api/clients/${id}/performance?jours=${jours}`, true);
  useTitre(`Performance, ${site?.nom ?? ""}`);
  const relu = async (): Promise<void> => { setRegler(false); await Promise.all([ressource.recharger(), clients.recharger()]); };
  return (
    <>
      <EnteteSite id={id} titre="Performance" />
      <Attendre ressource={ressource} lignes={8}>{(v) => {
        const pret = v.reliee && (v.lien.gsc !== null || v.lien.ga4 !== null);
        if (!pret) return agence ? <RelierSite id={id} lien={v.lien} reliee={v.reliee} fait={relu} /> : <div class="vide"><p>L'agence n'a pas encore relié ce site à Google</p></div>;
        const soucis = (["ga4", "gsc"] as const).filter((s) => v.soucis[s]);
        return (
          <>
            <div class="filtres">
              <div class="choix" role="group" aria-label="Période">{DUREES.map((d) => <button key={d} type="button" aria-pressed={jours === d} onClick={() => setJours(d)}>{d / 7} semaines</button>)}</div>
              {agence && <Bouton variante="lien" onClick={() => setRegler(true)}>Changer de propriétés</Bouton>}
            </div>
            <p class="discret coupure">{clore(`Du ${jourCourt(v.du)} au ${jourCourt(v.au)}`)} Google met trois jours à compléter ses chiffres.{v.lu !== null && ` Lus ${dateHeure(v.lu)}.`}</p>
            {soucis.map((s) => <Avis key={s} type="attention">{agence ? erreurGoogle(s, v.soucis[s]!) : `Les chiffres de ${s === "ga4" ? "Google Analytics" : "Search Console"} n'ont pas pu être mis à jour.`}{v[s] && " L'écran montre la dernière lecture."}</Avis>)}
            <Chiffres v={v} />
            {v.ga4 && <Visites g={v.ga4} jours={v.jours} />}
            {v.gsc && (affichages(v.gsc).affichages === 0
              ? <section class="bloc"><h2>Affichages dans l'IA de Google</h2><p class="discret">Search Console n'a compté aucun affichage dans AI Overviews ni dans AI Mode</p></section>
              : <section class="bloc"><h2>Affichages dans l'IA de Google</h2><Chronologie barres={enBarres(v.gsc.jours.map(([j, n]) => [j, n]))} titre="Affichages dans l'IA de Google" unite={["affichage", "affichages"]} note="Fois où un lien vers le site était visible dans AI Overviews ou AI Mode. L'application Gemini n'y est pas." /></section>)}
            <Pages v={v} />
            <NonDits />
            {regler && <Dialogue titre="Propriétés Google de ce site" onFermer={() => setRegler(false)}><RelierSite id={id} lien={v.lien} reliee fait={relu} /></Dialogue>}
          </>
        );
      }}</Attendre>
    </>
  );
}
