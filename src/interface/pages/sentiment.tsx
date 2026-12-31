// Sur quel ton les réponses parlent du client, ce qu'elles lui reprochent, et ce qu'elles affirment contre son propre site.

import { useState } from "preact/hooks";
import { FICHES, MOTEURS } from "../../commun/moteurs.ts";
import { TONS, type Motif, type Ton } from "../../commun/sentiment.ts";
import { comparer } from "../../commun/statistiques.ts";
import type { ComptesTon, VueAffirmations, VueSentiment } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, useAnnonce, useTitre } from "../composants/base.tsx";
import { EnteteSite, useSession } from "../composants/cadre.tsx";
import { Blocs, Fond } from "../composants/graphiques.tsx";
import { NomMoteur, NomsMoteurs } from "../composants/moteur.tsx";
import { LienExterne } from "../composants/texte.tsx";
import { BarreFiltres, Coupure, useFiltres, useSite } from "../filtres.tsx";
import { compter, dateCourte, enumerer, nombre, taux, typo } from "../format.ts";
import { NOMS_MOTIFS } from "../plan.ts";
import { Lien } from "../routeur.tsx";

const NOMS: Record<Ton, [string, string]> = { positif: ["favorable", "favorables"], neutre: ["neutre", "neutres"], reserve: ["avec réserve", "avec réserve"], negatif: ["critique", "critiques"] };
const TITRES: Record<Ton, string> = { positif: "Favorable", neutre: "Neutre", reserve: "Avec réserve", negatif: "Critique" };
const totaliser = (c: ComptesTon): number => TONS.reduce((t, ton) => t + c[ton], 0);
const ajouter = (tous: ComptesTon[]): ComptesTon => tous.reduce((t, c) => ({ positif: t.positif + c.positif, neutre: t.neutre + c.neutre, reserve: t.reserve + c.reserve, negatif: t.negatif + c.negatif }), { positif: 0, neutre: 0, reserve: 0, negatif: 0 });

/** Une barre de longueur fixe, coupée selon les tons. Les nombres sont écrits à côté : la couleur ne porte rien seule. */
const Barre = ({ comptes }: { comptes: ComptesTon }) => (
  <span class="barre-tons" aria-hidden="true">{TONS.map((t) => comptes[t] > 0 && <span key={t} class={t} style={{ flexGrow: comptes[t] }} />)}</span>
);
const detailler = (c: ComptesTon): string => TONS.filter((t) => c[t] > 0).map((t) => compter(c[t], ...NOMS[t])).join(", ");

function Tons({ v }: { v: VueSentiment }) {
  const presents = MOTEURS.filter((m) => v.moteurs[m]);
  const total = ajouter(presents.map((m) => v.moteurs[m]!));
  const n = totaliser(total);
  const avant = totaliser(v.avant);
  const [mal, malAvant] = [total.reserve + total.negatif, v.avant.reserve + v.avant.negatif];
  const ecart = comparer(mal, n, malAvant, avant);
  return (
    <section class="bloc carte">
      <h2>Ton des réponses</h2>
      <p class="resume-tons">{mal === 0 ? <>Aucune critique ni réserve dans les {compter(n, "réponse lue", "réponses lues")}</> : <><strong>{taux(mal, n)}</strong> des réponses lues portent une critique ou une réserve, {nombre(mal)} sur {nombre(n)}{ecart && `. ${taux(malAvant, avant)} sur la période d'avant${ecart.net ? "" : ", trop peu pour conclure"}`}</>}</p>
      <Blocs libelle="Ton des réponses lues" parts={TONS.map((t) => ({ cle: t, nom: TITRES[t], n: total[t], classe: t }))} />
      <ul class="legende">{TONS.map((t) => <li key={t}><span class={`pastille-ton ${t}`} aria-hidden="true" />{TITRES[t]} <strong>{nombre(total[t])}</strong></li>)}</ul>
      {presents.length > 1 && <ul class="tons">{presents.map((m) => <li key={m}><NomMoteur moteur={m} /><Barre comptes={v.moteurs[m]!} /><span class="discret">{detailler(v.moteurs[m]!)}</span></li>)}</ul>}
    </section>
  );
}

function Themes({ v, motif, choisir }: { v: VueSentiment; motif: Motif | null; choisir: (m: Motif | null) => void }) {
  const [bons, mauvais] = [v.eloges.reduce((t, l) => t + l.n, 0), v.reproches.reduce((t, l) => t + l.n, 0)];
  const avis = bons + mauvais;
  if (avis === 0) return null;
  const plus = Math.max(...v.eloges.map((l) => l.n), ...v.reproches.map((l) => l.n));
  const liste = (lignes: VueSentiment["eloges"], filtre: boolean) => (
    <ul class={`parts themes ${filtre ? "reserve" : "positif"}`}>{lignes.map((l) => (
      <li key={l.motif}>
        {filtre ? <button type="button" class="lien" aria-pressed={motif === l.motif} onClick={() => choisir(motif === l.motif ? null : l.motif)}>{NOMS_MOTIFS[l.motif]}</button> : <span>{NOMS_MOTIFS[l.motif]}</span>}
        <Fond n={l.n} plus={plus} />
        <strong>{taux(l.n, avis)}</strong>
        <span class="discret">{compter(l.n, "réponse")}{l.mots.length > 0 && ` : ${enumerer(l.mots.map((m) => `"${m}"`))}`}</span>
      </li>
    ))}</ul>
  );
  return (
    <section class="bloc carte">
      <h2>Thèmes</h2>
      <p class="aide">Part de chaque thème dans les {compter(avis, "réponse qui porte", "réponses qui portent")} un avis, avec les mots employés</p>
      <div class="duo deux-themes">
        <div><h3>Favorables <span class="discret">{taux(bons, avis)}</span></h3>{bons === 0 ? <p class="discret">Aucun avis favorable</p> : liste(v.eloges, false)}</div>
        <div><h3>Critiques et réserves <span class="discret">{taux(mauvais, avis)}</span></h3>{mauvais === 0 ? <p class="discret">Aucune critique ni réserve</p> : liste(v.reproches, true)}</div>
      </div>
    </section>
  );
}

const MONTREES = 10;

function Phrases({ v, motif, oublier }: { v: VueSentiment; motif: Motif | null; oublier: () => void }) {
  const [ton, setTon] = useState<"tous" | "negatif" | "reserve">("tous");
  const [tout, setTout] = useState(false);
  if (v.phrases.length === 0) return null;
  const choisies = v.phrases.filter((p) => (ton === "tous" || p.ton === ton) && (!motif || p.motif === motif));
  const visibles = tout ? choisies : choisies.slice(0, MONTREES);
  return (
    <section class="bloc">
      <h2>Critiques et réserves{motif && <span class="discret">{NOMS_MOTIFS[motif]}, <button type="button" class="lien" onClick={oublier}>tout afficher</button></span>}</h2>
      <div class="choix" role="group" aria-label="Ton">
        {([["tous", "Toutes"], ["negatif", "Critiques"], ["reserve", "Réserves"]] as const).map(([t, nom]) => <button key={t} type="button" aria-pressed={ton === t} onClick={() => { setTon(t); setTout(false); }}>{nom}</button>)}
      </div>
      {choisies.length === 0 ? <p class="discret">Aucune phrase de ce genre sur la période</p> : (
        <ul class="verbatims">{visibles.map((p) => (
          <li key={p.id}>
            <p>{typo(p.phrase)}</p>
            <p class="discret ton-de-phrase"><span class={`pastille-ton ${p.ton}`} aria-hidden="true" />{p.ton === "negatif" ? "Critique" : "Réserve"}, {NOMS_MOTIFS[p.motif].toLowerCase()}, <NomsMoteurs moteurs={[p.moteur]} />, le {dateCourte(p.cree)}</p>
            <p class="discret"><Lien vers={`/clients/${v.client.id}/questions/${p.question}`}>{typo(p.texte)}</Lien></p>
          </li>
        ))}</ul>
      )}
      {visibles.length < choisies.length && <button type="button" class="lien" onClick={() => setTout(true)}>Voir les {nombre(choisies.length)} phrases</button>}
    </section>
  );
}

const ARRETS: Record<NonNullable<VueSentiment["arret"]>, string> = {
  coupee: "La lecture du ton est coupée dans les réglages.", sans_cle: "Aucune clé d'API n'est configurée pour lire ces réponses.", plafond: "Le plafond du mois est atteint : la lecture reprendra le mois prochain, ou dès qu'il sera relevé.",
};

function Affirmations({ id }: { id: string }) {
  const annoncer = useAnnonce();
  const { moi } = useSession();
  const ressource = useDonnees<VueAffirmations>(`/api/clients/${id}/affirmations`, true);
  const base = `/api/clients/${id}/affirmations`;
  const ecarter = useAction(async (ligne: string, ecartee: boolean) => {
    await envoyer("PATCH", `${base}/${ligne}`, { ecartee });
    await ressource.recharger();
    annoncer(ecartee ? "Rapprochement écarté" : "Rapprochement remis");
  });
  const relire = useAction(async () => {
    await envoyer("POST", `${base}/relire`);
    await ressource.recharger();
    annoncer("Le site sera relu dans quelques minutes");
  });
  return (
    <section class="bloc">
      <h2>Affirmations que le site contredit</h2>
      <Attendre ressource={ressource} lignes={3}>{(v) => {
        const [visibles, ecartees] = [v.lignes.filter((l) => !l.ecartee), v.lignes.filter((l) => l.ecartee)];
        const erreur = ecarter.erreur ?? relire.erreur;
        return (
          <>
            <p class="aide">{v.site === null ? "Le site du client sert de référence. Il sera lu dès qu'une réponse affirmera un fait vérifiable : un prix, un délai, une date."
              : v.site.passages === 0 ? `Aucun fait vérifiable trouvé sur ${v.site.domaine}, lu le ${dateCourte(v.site.lu)}. Rien ne peut être comparé.`
                : `${compter(v.verifiees, "phrase comparée", "phrases comparées")} à ${compter(v.site.pages.length, "page")} de ${v.site.domaine}, ${v.site.pages.length < 2 ? "lue" : "lues"} le ${dateCourte(v.site.lu)}, sur 90 jours. Un désaccord ne dit pas qui a raison : le site peut être en retard.`}
            {v.attente > 0 && ` ${compter(v.attente, "phrase attend", "phrases attendent")} encore.`}</p>
            {erreur && <Avis type="erreur">{erreur}</Avis>}
            {visibles.length === 0 ? v.verifiees > 0 && <p class="discret note">{ecartees.length > 0 ? "Aucun autre désaccord trouvé" : "Aucun désaccord trouvé"}</p> : (
              <ul class="desaccords">{visibles.map((l) => (
                <li key={l.id}>
                  <div><h3>L'IA écrit</h3><blockquote>{typo(l.phrase)}</blockquote>
                    <p class="discret"><NomsMoteurs moteurs={l.moteurs} />, {l.k > 1 ? `${compter(l.k, "réponse")}, la dernière le ${dateCourte(l.vu)}` : `le ${dateCourte(l.vu)}`}{l.autres > 0 && `, ${compter(l.autres, "autre formulation", "autres formulations")}`}</p>
                    <p class="discret"><Lien vers={`/clients/${id}/questions/${l.question.id}`}>{typo(l.question.texte)}</Lien></p></div>
                  <div><h3>Le site écrit</h3><blockquote>{typo(l.preuve)}</blockquote>
                    <p class="discret"><LienExterne url={l.url}>{l.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</LienExterne></p></div>
                  <Bouton variante="lien" disabled={ecarter.enCours} onClick={() => void ecarter.lancer(l.id, true)}>Écarter ce rapprochement</Bouton>
                </li>
              ))}</ul>
            )}
            {ecartees.length > 0 && (
              <details class="ecartes">
                <summary>{compter(ecartees.length, "rapprochement écarté", "rapprochements écartés")}</summary>
                <ul class="lignes">{ecartees.map((l) => <li key={l.id}><span>{typo(l.phrase)}</span><Bouton variante="lien" disabled={ecarter.enCours} onClick={() => void ecarter.lancer(l.id, false)}>Remettre</Bouton></li>)}</ul>
              </details>
            )}
            {v.site && moi.role !== "client" && <Bouton variante="lien" enCours={relire.enCours} onClick={() => void relire.lancer()}>Relire le site</Bouton>}
          </>
        );
      }}</Attendre>
    </section>
  );
}

export function PageSentiment({ id }: { id: string }) {
  const site = useSite(id);
  const { filtres, changer, adresse } = useFiltres(id);
  const [motif, setMotif] = useState<Motif | null>(null);
  const ressource = useDonnees<VueSentiment>(`/api/clients/${id}/sentiment?${adresse}`, true);
  useTitre(`Sentiment, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Sentiment" />
      <BarreFiltres site={id} filtres={filtres} changer={changer} />
      <Attendre ressource={ressource} lignes={8}>{(v) => {
        const lues = Object.values(v.moteurs).reduce((t, c) => t + totaliser(c), 0);
        // Un filtre peut faire disparaître le thème choisi : il ne retient alors plus rien.
        const vise = v.reproches.some((r) => r.motif === motif) ? motif : null;
        return (
          <>
            <Coupure depuis={v.depuis} />
            {v.attente > 0 && <Avis type={v.arret ? "attention" : "info"}>{compter(v.attente, "réponse reste", "réponses restent")} à lire. {v.arret ? ARRETS[v.arret] : "La lecture avance chaque minute."}</Avis>}
            {lues === 0 ? <div class="vide"><p>{v.n === 0 ? `Aucune réponse ne nomme ${v.client.nom} sur la période` : v.n === v.exclues ? "Aucune réponse à lire sur la période" : "Aucune réponse lue pour l'instant"}</p></div>
              : <><Tons v={v} /><Themes v={v} motif={vise} choisir={setMotif} /><Phrases v={v} motif={vise} oublier={() => setMotif(null)} /></>}
            {v.exclues > 0 && <p class="discret note">{compter(v.exclues, "réponse")} de {FICHES.gemini.nom} {v.exclues < 2 ? "appuyée" : "appuyées"} sur la recherche Google {v.exclues < 2 ? "n'est pas lue" : "ne sont pas lues"} : ses conditions interdisent de les analyser. Les autres réponses de Gemini le sont.</p>}
          </>
        );
      }}</Attendre>
      <Affirmations id={id} />
    </>
  );
}
