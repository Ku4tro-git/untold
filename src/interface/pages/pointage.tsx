// Les blocs du pointage, partagés entre l'aperçu, l'onglet Concurrents et le rapport ouvert sans compte.

import { useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { FICHES, MOTEURS } from "../../commun/moteurs.ts";
import { comparer } from "../../commun/statistiques.ts";
import type { Compte, Ecart, MarqueGeo, Mesure, Periode, Pointage } from "../../commun/types.ts";
import { Avis, Selection } from "../composants/base.tsx";
import { Courbe } from "../composants/courbe.tsx";
import { Signal, Suite, Traits, useColonne } from "../composants/traits.tsx";
import { compter, decimal, fourchette, nombre, phraseCase, taux, typo } from "../format.ts";
import { retenir, type Comparees } from "../filtres.tsx";
import { Lien } from "../routeur.tsx";
import { MEME_PART, REFERENCE } from "../textes.ts";

/** Marques et courbe selon ce choix. Sans concurrents GEO à montrer, ce sont toujours les marques suivies. */
export function lire(p: Pointage, comparees: Comparees): Pick<Pointage, "evolution"> & { marques: Comptee[]; n: number; toutes: boolean } {
  if (comparees === "suivies" || !p.geo) return { marques: p.marques, evolution: p.evolution, n: p.total.n, toutes: false };
  const { marques, parReleve, n } = p.geo;
  return { marques, n, toutes: true, evolution: p.evolution.map((e) => ({ ...e, marques: { ...e.marques, ...parReleve[e.releveId] } })) };
}

/** Un relevé coupé en route se lit avec prudence : on le dit, dans l'application comme dans le rapport. */
export function Incomplet({ p }: { p: Pointage }) {
  const { releve } = p;
  if (!releve || releve.statut === "encours" || releve.recues >= 0.9 * releve.prevues) return null;
  return <Avis type="attention">Relevé incomplet : {compter(releve.recues, "réponse reçue", "réponses reçues")} sur {releve.prevues} prévues. Les évolutions sont calculées sur les questions mesurées aux deux relevés.</Avis>;
}

export function Variation({ ecart, partielle, periode }: { ecart: Ecart | null | undefined; partielle: boolean; periode: Periode }) {
  const lu = ecart && comparer(ecart.apres[0], ecart.apres[1], ecart.avant[0], ecart.avant[1]);
  if (!lu) return null;
  if (lu.points === 0 && !lu.net) return <span class="variation">{MEME_PART[periode]}{partielle ? ", à questions égales" : ""}</span>;
  const signe = lu.points > 0 ? "+" : lu.points < 0 ? "\u2212" : "";
  const sens = !lu.net ? "" : lu.points > 0 ? "hausse" : "baisse";
  return <span class={`variation ${sens}`}>{signe}{Math.abs(lu.points)}{"\u00A0"}{Math.abs(lu.points) < 2 ? "point" : "points"} {REFERENCE[periode]}{partielle ? ", à questions égales" : ""}{lu.net ? "" : ", trop peu pour conclure"}</span>;
}

type Afficher = "toutes" | "absent" | "nomme";

/** La feuille de pointage : un trait par réponse, et le total de chaque colonne et de chaque ligne. */
export function TableauPointage({ p, lier, periode }: { p: Pointage; lier: boolean; periode: Periode }) {
  const [afficher, setAfficher] = useState<Afficher>("toutes");
  const [tableau, place] = useColonne();
  const { total, comparaison } = p;
  const moteurs = MOTEURS.filter((m) => p.parMoteur[m]);
  const plusieurs = moteurs.length > 1;
  const nommee = (q: Pointage["questions"][number]): boolean => Object.values(q.cases).some((c) => c.nomme > 0);
  const visibles = p.questions.filter((q) => afficher === "toutes" || (Object.keys(q.cases).length > 0 && nommee(q) === (afficher === "nomme")));
  const themes = [...new Set(visibles.map((q) => q.theme))];
  const colonnes = moteurs.length + (plusieurs ? 2 : 1);
  const chiffre = (k: number, n: number) => (n > 0 ? <><strong>{taux(k, n)}</strong><span>{nombre(k)}{"\u00A0"}sur{"\u00A0"}{nombre(n)}</span></> : <span>Sans recherche web</span>);
  const ligneTotal = (sens: "nomme" | "cite", titre: string, base: (m: Mesure) => number) => (
    <tr class={sens}>
      <th scope="row">
        <span class="titre"><Signal sens={sens} />{titre}</span>
        {base(total) > 0 ? <><Variation ecart={comparaison?.[sens]} partielle={comparaison?.partielle ?? false} periode={periode} /><span>Marge d'erreur : {fourchette(total[sens], base(total))}</span></> : <span>Aucun moteur n'a répondu avec une recherche web</span>}
      </th>
      {moteurs.map((m) => <td key={m}>{chiffre(p.parMoteur[m]![sens], base(p.parMoteur[m]!))}</td>)}
      {plusieurs && <td class="total">{chiffre(total[sens], base(total))}</td>}
    </tr>
  );
  return (
    <section class="bloc feuille">
      <h2 class="invisible">Pointage</h2>
      <table class="pointage" ref={tableau} style={{ "--moteurs": moteurs.length }}>
        <thead><tr><td />{moteurs.map((m) => <th key={m} scope="col">{FICHES[m].nom}</th>)}{plusieurs && <th class="total" scope="col">Total</th>}</tr></thead>
        <tbody class="totaux">
          {ligneTotal("nomme", `Nomment ${p.client.nom}`, (m) => m.n)}
          {ligneTotal("cite", "Citent son site", (m) => m.citables)}
        </tbody>
        <tbody class="tri"><tr><td colSpan={colonnes}><Selection discret libelle="Questions affichées" valeur={afficher} onChange={setAfficher} options={[
          ["toutes", `Toutes les questions (${p.questions.length})`], ["absent", `Où ${p.client.nom} n'apparaît jamais`], ["nomme", `Où ${p.client.nom} est nommé`],
        ]} />{visibles.length === 0 && <p class="discret">Aucune question dans ce cas</p>}</td></tr></tbody>
        {themes.map((theme) => (
          <tbody key={theme ?? ""}>
            {theme && <tr class="theme"><th colSpan={colonnes} scope="rowgroup">{theme}</th></tr>}
            {visibles.filter((q) => q.theme === theme).map((q) => {
              const cases = moteurs.flatMap((m) => q.cases[m] ?? []);
              const [k, n] = [cases.reduce((t, c) => t + c.nomme, 0), cases.reduce((t, c) => t + c.n, 0)];
              return (
                <tr key={q.id} class={q.active ? "question" : "question ancienne"}>
                  <th scope="row">{lier ? <Lien vers={`/clients/${p.client.id}/questions/${q.id}`}>{typo(q.texte)}</Lien> : typo(q.texte)}{!q.active && <span>Plus suivie</span>}</th>
                  {moteurs.map((m) => {
                    const c = q.cases[m];
                    // Sur une longue période, la case ne montre que les dernières réponses : le compte les donne toutes.
                    return <td key={m}>{c ? <span class="case-traits"><Traits traits={c.traits} place={place} libelle={phraseCase(FICHES[m].nom, c)} />{c.n > c.traits.length && <span>{c.nomme} sur {c.n}</span>}</span> : <span>Pas encore</span>}</td>;
                  })}
                  {plusieurs && <td class="total">{n > 0 && `${k} sur ${n}`}</td>}
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </section>
  );
}

export type Comptee = Pick<MarqueGeo, "id" | "nom" | "n" | "rang" | "estClient" | "couleur" | "premier" | "moteurs"> & Partial<Pick<MarqueGeo, "suivie" | "proche">>;

/** Une ligne par marque, un trait par réponse qui la nomme, comme on dépouille un vote. */
export function Depouillement({ marques, n, precision, gestes }: { marques: Comptee[]; n: number; precision?: (m: Comptee) => ComponentChildren; gestes?: (m: Comptee) => ComponentChildren }) {
  return (
    <table class={gestes ? "depouillement avec-gestes" : "depouillement"}>
      <thead><tr><th scope="col">Marque</th><th scope="col">Réponses qui la nomment, sur {nombre(n)}</th><th scope="col" class="droite">Part</th><th scope="col" class="droite">Place moyenne</th>{gestes && <td />}</tr></thead>
      <tbody>{marques.map((m) => (
        <tr key={m.id} class={m.estClient ? "cliente" : m.suivie === false ? "autre" : undefined}>
          <th scope="row">{m.nom}{precision?.(m)}</th>
          <td class="traces">{m.n > 0 ? <Suite n={m.n} sur={n} libelle={`${m.nom} : ${compter(m.n, "réponse")} sur ${nombre(n)}`} /> : <span class="discret">Jamais nommée</span>}</td>
          <td class="part">{taux(m.n, n)}</td>
          <td class="rang">{m.rang === null ? "" : decimal(m.rang)}</td>
          {gestes && <td class="gestes">{gestes(m)}</td>}
        </tr>
      ))}</tbody>
    </table>
  );
}

export function PartDeVoix({ marques }: { marques: Comptee[] }) {
  const mentions = marques.reduce((t, m) => t + m.n, 0);
  const { n: cliente = 0, nom } = marques.find((m) => m.estClient) ?? {};
  if (mentions === 0) return null;
  return <p class="voix">Part de voix{nom && ` de ${nom}`} : <strong>{taux(cliente, mentions)}</strong>, {compter(cliente, "mention")} sur {nombre(mentions)}</p>;
}

/** Les marques de la fiche. */
export const QuiEstNomme = ({ p, children }: { p: Pointage; children?: ComponentChildren }) => (
  <section class="bloc">
    <h2>Qui est nommé</h2>
    <Depouillement marques={p.marques} n={p.total.n} />
    <PartDeVoix marques={p.marques} />
    {children}
  </section>
);

export function Evolution({ p, comparees = "suivies" }: { p: Pointage; comparees?: Comparees }) {
  const { marques, evolution, toutes } = lire(p, comparees);
  const grises = toutes && marques.some((m) => m.suivie === false && m.n > 0);
  return (
    <section class="bloc">
      <h2>Relevé par relevé{evolution.length > 1 && <span class="discret">les {evolution.length} derniers, toutes périodes</span>}</h2>
      {evolution.length < 2 ? <p class="discret">La courbe commence au deuxième relevé</p>
        : <Courbe evolution={evolution} marques={marques} note={`Bande verte : marge d'erreur de ${p.client.nom}${grises ? ". Tirets : marques hors de la fiche." : ""}`} />}
    </section>
  );
}

/** Une case avant ou après : des traits tant qu'ils se comptent d'un coup d'œil, un nombre au-delà. */
const Cote = ({ c, libelle }: { c: Compte; libelle: string }) => {
  const phrase = `${libelle} : ${compter(c.nomme, "réponse")} sur ${c.n}`;
  return c.n <= 5 ? <Traits petit traits={"1".repeat(c.nomme) + "0".repeat(c.n - c.nomme)} libelle={phrase} /> : <>{c.nomme} sur {c.n}</>;
};

export function Mouvements({ p, lier }: { p: Pointage; lier: boolean }) {
  const [tout, setTout] = useState(false);
  const texte = (id: string): string => typo(p.questions.find((q) => q.id === id)?.texte ?? "Question retirée");
  const visibles = tout ? p.mouvements : p.mouvements.slice(0, 6);
  return (
    <section class="bloc">
      <h2>Ce qui a changé</h2>
      {!p.comparaison ? <p class="discret">{p.releves.length < 2 ? "La comparaison commence au deuxième relevé" : "Aucun relevé sur la période d'avant, rien à comparer"}</p> : p.mouvements.length === 0 ? <p class="discret">Aucun changement au-delà du hasard, question par question</p> : (
        <table class="mouvements">
          <thead><tr><th scope="col">Moteur</th><th scope="col">Avant</th><th scope="col">Après</th><th scope="col">Question</th></tr></thead>
          <tbody>{visibles.map((m) => (
            <tr key={`${m.questionId}${m.moteur}`}>
              <th scope="row">{FICHES[m.moteur].nom}</th>
              <td><Cote c={m.avant} libelle="Avant" /></td><td><Cote c={m.apres} libelle="Après" /></td>
              <td class="question">{lier ? <Lien vers={`/clients/${p.client.id}/questions/${m.questionId}`} onClick={() => retenir(`moteur:${m.questionId}`, m.moteur)}>{texte(m.questionId)}</Lien> : texte(m.questionId)}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {p.mouvements.length > 0 && <p class="discret note">Les écarts plus petits peuvent tenir au hasard et ne sont pas listés</p>}
      {p.mouvements.length > 6 && !tout && <button type="button" class="lien" onClick={() => setTout(true)}>Voir les {p.mouvements.length} changements</button>}
    </section>
  );
}

export const SourcesCitees = ({ p, children }: { p: Pointage; children?: ComponentChildren }) => (
  <section class="bloc">
    <h2>Sites cités</h2>
    {p.sources.length === 0 ? <p class="discret">Aucune source citée sur la période</p> : (
      <table class="sites">
        <thead><tr><th scope="col">Site</th><th scope="col" class="droite">Réponses</th></tr></thead>
        <tbody>{p.sources.map((s) => {
          const marque = p.marques.find((m) => m.id === s.marqueId);
          return (
            <tr key={s.domaine} class={marque?.estClient ? "cliente" : undefined}>
              <th scope="row"><span class="domaine">{s.domaine}</span>{marque && <span class="discret"> {marque.estClient ? "son site" : marque.nom}</span>}</th><td class="droite">{nombre(s.citee)}</td>
            </tr>
          );
        })}</tbody>
      </table>
    )}
    {children}
  </section>
);

export function EcartApplication({ p }: { p: Pointage }) {
  if (p.application.length === 0) return null;
  return (
    <section class="bloc">
      <h2>API et application comparées</h2>
      <table class="comparees">
        <thead><tr><th scope="col">Moteur</th><th scope="col" class="droite">Nommé, API</th><th scope="col" class="droite">Nommé, application</th></tr></thead>
        <tbody>{p.application.map((l) => (
          <tr key={l.moteur}><th scope="row">{FICHES[l.moteur].nom}</th>
            <td class="droite">{taux(l.api.nomme, l.api.n)} <span class="discret">sur {l.api.n}</span></td>
            <td class="droite">{taux(l.application.nomme, l.application.n)} <span class="discret">sur {l.application.n}</span></td></tr>
        ))}</tbody>
      </table>
      <p class="discret note">Questions dont une réponse a été recopiée depuis l'application, sur 90 jours</p>
    </section>
  );
}
