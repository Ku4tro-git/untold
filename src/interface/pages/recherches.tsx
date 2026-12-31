// Toutes les questions suivies, ce que chaque IA y répond, et les recherches qu'elle a lancées avant de répondre.

import type { ComponentChildren } from "preact";
import { useCallback, useMemo, useState } from "preact/hooks";
import { trouver } from "../../commun/detection.ts";
import { ETAPES, INTENTIONS, NOMS_ETAPES, NOMS_INTENTIONS, PORTEES, profiler, type Portee, type Profil } from "../../commun/intentions.ts";
import { compterMots, contientAnnee, contientMot, sansAccent } from "../../commun/mots.ts";
import { FICHES, MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { Case, DetailQuestion, FiltreMoteur, Reponse, VueRecherches } from "../../commun/types.ts";
import { useDonnees } from "../api.ts";
import { Attendre, Selection, useTitre } from "../composants/base.tsx";
import { EnteteSite } from "../composants/cadre.tsx";
import { Blocs } from "../composants/graphiques.tsx";
import { Icone } from "../composants/icones.tsx";
import { NomMoteur, NomsMoteurs } from "../composants/moteur.tsx";
import { TexteReponse } from "../composants/texte.tsx";
import { Legende, Traits, useColonne } from "../composants/traits.tsx";
import { BarreFiltres, Coupure, releveLu, retenir, retient, useFiltres, usePasse, useRetenu, useSite } from "../filtres.tsx";
import { compter, dateLongue, decimal, nombre, phraseCase, rang, taux, typo } from "../format.ts";
import { Lien } from "../routeur.tsx";

type Presence = "toutes" | "jamais" | "parfois" | "toujours";
type Question = VueRecherches["questions"][number];

const compte = (cases: Case[]): { k: number; n: number } => cases.reduce((t, c) => ({ k: t.k + c.nomme, n: t.n + c.n }), { k: 0, n: 0 });
const presenceDe = (q: Question): Presence | null => {
  const { k, n } = compte(Object.values(q.cases));
  return n === 0 ? null : k === 0 ? "jamais" : k === n ? "toujours" : "parfois";
};
/** Les valeurs les plus fréquentes, avec leur nombre. */
const denombrer = (valeurs: string[]): Array<[string, number]> => {
  const total = new Map<string, number>();
  for (const v of valeurs) total.set(v, (total.get(v) ?? 0) + 1);
  return [...total].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
};

// Une question dépliée : une colonne par IA, avec sa réponse

/** La réponse telle que l'IA l'a écrite. Repliée au-delà de quelques lignes, pour garder les trois colonnes en regard. */
function Reponses({ reponses, d, suivies }: { reponses: Reponse[]; d: DetailQuestion; suivies: DetailQuestion["marques"] }) {
  const [vue, setVue] = useState(0);
  const [entiere, setEntiere] = useState(false);
  const [deborde, setDeborde] = useState(false);
  const r = reponses[vue] ?? reponses[0]!;
  const mesurer = useCallback((element: HTMLDivElement | null) => { if (element) setDeborde(element.scrollHeight > element.clientHeight + 4); }, [r.id]);
  return (
    <div>
      {reponses.length > 1 && <div class="choix numeros" role="group" aria-label="Réponse affichée">{reponses.map((x, i) => (
        <button type="button" key={x.id} aria-label={`Réponse ${i + 1}`} aria-pressed={x === r} onClick={() => { setVue(i); setEntiere(false); }}>{i + 1}</button>
      ))}</div>}
      {r.texte ? (
        <>
          <div class={entiere ? "texte-ia" : "texte-ia repliee"} ref={mesurer}><TexteReponse texte={r.texte} marques={suivies} autres={new Set(d.geo.map((g) => g.id))} sources={r.sources} /></div>
          {(deborde || entiere) && <button type="button" class="lien" aria-expanded={entiere} onClick={() => setEntiere(!entiere)}>{entiere ? "Replier la réponse" : "Lire toute la réponse"}</button>}
        </>
      ) : <p class="discret">Texte effacé à la fin de sa durée de conservation. Les mesures restent.</p>}
    </div>
  );
}

function ReponsesDe({ moteur, d }: { moteur: MoteurId; d: DetailQuestion }) {
  const reponses = d.reponses.filter((r) => r.moteur === moteur);
  const c = d.historique.find((h) => h.releveId === d.releveId)?.cases[moteur];
  const suivies = useMemo(() => [...d.marques, ...d.geo.map(({ id, nom }) => ({ id, nom, variantes: [], domaines: [], estClient: false, casse: true, couleur: null }))], [d]);
  const noms = useMemo(() => denombrer(reponses.flatMap((r) => (r.texte ? [...new Set(trouver(r.texte, suivies).map((o) => o.marqueId))] : [])))
    .flatMap(([id, n]) => { const m = suivies.find((x) => x.id === id); return m && !m.estClient ? [{ nom: m.nom, n }] : []; }), [d, moteur]);
  if (!c || reponses.length === 0) return <section><h3><NomMoteur moteur={moteur} /></h3><p class="discret">Pas de réponse à ce relevé</p></section>;
  const recherches = denombrer(reponses.flatMap((r) => r.requetes));
  const cites = denombrer(reponses.filter((r) => r.recherche).flatMap((r) => [...new Set(r.sources.filter((s) => s.c && s.d).map((s) => s.d))]));
  const duClient = (domaine: string): boolean => reponses.some((r) => r.sources.some((s) => s.d === domaine && d.marques.some((m) => m.estClient && m.id === s.m)));
  const liste = (titre: string, lignes: Array<[string, number]>, vide: string, max: number, rendre: (texte: string) => ComponentChildren = (t) => t) => (
    <div>
      <h4>{titre}</h4>
      {lignes.length === 0 ? <p class="discret">{vide}</p> : <ul class="comptes">{lignes.slice(0, max).map(([texte, n]) => <li key={texte}><span>{rendre(texte)}</span>{reponses.length > 1 && <span class="discret">{n}</span>}</li>)}</ul>}
      {lignes.length > max && <p class="discret">et {lignes.length - max} de plus</p>}
    </div>
  );
  return (
    <section>
      <h3><NomMoteur moteur={moteur} /></h3>
      <div class="constat"><Traits petit traits={c.traits} libelle={phraseCase(FICHES[moteur].nom, c)} /><span>{c.nomme === 0 ? `Ne nomme pas ${d.client.nom}` : `${c.n === 1 ? `Nomme ${d.client.nom}` : `Le nomme ${c.nomme} fois sur ${c.n}`}${c.rang === null ? "" : `, place ${c.nomme > 1 ? "moyenne " : ""}${rang(c.rang)}`}`}</span></div>
      <Reponses reponses={reponses} d={d} suivies={suivies} />
      {liste("Autres marques nommées", noms.map(({ nom, n }): [string, number] => [nom, n]), "Aucune", 5)}
      {liste("Recherches lancées", recherches, reponses.some((r) => r.recherche) ? "Aucune" : "Recherche web coupée", 6)}
      {liste("Sites cités", cites, "Aucun", 5, (domaine) => <span class={duClient(domaine) ? "domaine cliente" : "domaine"}>{domaine}</span>)}
    </section>
  );
}

function Detail({ site, question, moteurs, releve }: { site: string; question: string; moteurs: MoteurId[]; releve: string | null }) {
  const ressource = useDonnees<DetailQuestion>(`/api/clients/${site}/questions/${question}${releve ? `?releve=${releve}` : ""}`);
  return (
    <Attendre ressource={ressource} lignes={4}>{(d) => {
      const date = d.historique.find((h) => h.releveId === d.releveId)?.date;
      return (
        <>
          {date && <p class="discret">{releve === d.releveId ? "Réponses du relevé du" : "Réponses du dernier relevé,"} {dateLongue(date)}</p>}
          <div class="par-ia" style={{ "--ia": moteurs.length }}>{moteurs.map((m) => <ReponsesDe key={m} moteur={m} d={d} />)}</div>
          <p class="note"><Lien class="lien" vers={`/clients/${site}/questions/${question}`}>Voir l'historique et les sources de cette question</Lien></p>
        </>
      );
    }}</Attendre>
  );
}

// Ce que cherchent les personnes qui posent ces questions

type Axe = keyof Profil;
type Choix = { axe: Axe; valeur: string } | null;
type Profilee = Question & { profil: Profil };

const nommerPortee = (p: Portee, nom: string): string => ({ sans: "Sans marque", client: `Avec ${nom}`, concurrent: "Avec un concurrent" })[p];

/** Trois répartitions des questions. Chaque ligne filtre le tableau, et donne la présence du client sur ses questions. */
function Profils({ questions, nom, choix, choisir }: { questions: Profilee[]; nom: string; choix: Choix; choisir: (c: Choix) => void }) {
  const axes: Array<{ axe: Axe; titre: string; valeurs: Array<[string, string]> }> = [
    { axe: "etape", titre: "Étape d'achat", valeurs: ETAPES.map((e) => [e, NOMS_ETAPES[e]]) },
    { axe: "intention", titre: "Intention", valeurs: INTENTIONS.map((i) => [i, NOMS_INTENTIONS[i]]) },
    { axe: "marque", titre: "Avec ou sans marque", valeurs: PORTEES.map((p) => [p, nommerPortee(p, nom)]) },
  ];
  return (
    <section class="bloc carte">
      <h2>Profil des questions</h2>
      <div class="profils">{axes.map(({ axe, titre, valeurs }) => (
        <div key={axe}>
          <h3>{titre}</h3>
          <Blocs libelle={titre} parts={valeurs.map(([valeur, libelle], i) => ({ cle: valeur, nom: libelle, n: questions.filter((q) => q.profil[axe] === valeur).length, classe: `palier-${i + 1}` }))} />
          <ul class="profil">{valeurs.map(([valeur, libelle], i) => {
            const siennes = questions.filter((q) => q.profil[axe] === valeur);
            const { k, n } = compte(siennes.flatMap((q) => Object.values(q.cases)));
            const ici = choix?.axe === axe && choix.valeur === valeur;
            return (
              <li key={valeur}>
                <span class={`pastille palier-${i + 1}`} aria-hidden="true" />
                <button type="button" class="lien" aria-pressed={ici} disabled={siennes.length === 0} onClick={() => choisir(ici ? null : { axe, valeur })}>{libelle}</button>
                <span class="discret">{siennes.length === 0 ? "Aucune question" : compter(siennes.length, "question")}</span>
                {n > 0 && <span class="nommee"><span class="rail" aria-hidden="true"><span style={{ width: `${(k / n) * 100}%` }} /></span><span class="discret">Marque nommée à {taux(k, n)}</span></span>}
              </li>
            );
          })}</ul>
        </div>
      ))}</div>
      <p class="discret note">Classement automatique, d'après les mots de chaque question. Une question qui nomme déjà une marque suivie avance d'une étape.</p>
    </section>
  );
}

// Par question

function ParQuestion({ v, site, nom, releve, cherche }: { v: VueRecherches; site: string; nom: string; releve: string | null; cherche: string }) {
  const [presence, setPresence] = usePasse<Presence>(`presence:${site}`, "toutes");
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [choix, setChoix] = useState<Choix>(null);
  const questions = useMemo(() => v.questions.map((q): Profilee => ({ ...q, profil: profiler(q.texte, v.marques) })), [v]);
  const total = (p: Presence): number => v.questions.filter((q) => presenceDe(q) === p).length;
  const mot = sansAccent(cherche.trim());
  const visibles = questions.filter((q) => (!choix || q.profil[choix.axe] === choix.valeur) && (presence === "toutes" || presenceDe(q) === presence) && (!mot || sansAccent(q.texte).includes(mot)));
  const [tableau, place] = useColonne();
  const colonnes = v.moteurs.length + 3;
  return (
    <>
    {questions.length > 0 && <Profils questions={questions} nom={nom} choix={choix} choisir={setChoix} />}
    <section class="bloc">
      <header class="sous-entete"><h2>{visibles.length === questions.length ? "Questions" : `${nombre(visibles.length)} sur ${compter(questions.length, "question")}`}</h2>{choix && <button type="button" class="lien" onClick={() => setChoix(null)}>Voir toutes les questions</button>}</header>
      <div class="filtres"><Selection discret libelle={`Présence de ${nom}`} valeur={presence} onChange={setPresence} options={[
        ["toutes", `Toutes les questions (${v.questions.length})`], ["jamais", `${nom} jamais nommé (${total("jamais")})`], ["parfois", `${nom} parfois nommé (${total("parfois")})`], ["toujours", `${nom} toujours nommé (${total("toujours")})`],
      ]} /></div>
      {visibles.length === 0 ? <p class="discret">Aucune question dans ce cas</p> : (
        <table class="pointage questions" ref={tableau} style={{ "--moteurs": v.moteurs.length }}>
          <thead><tr><td />{v.moteurs.map((m) => <th key={m} scope="col"><NomMoteur moteur={m} /></th>)}<th scope="col" class="chiffre">Fan-outs</th><th scope="col" class="total">Nommé</th></tr></thead>
          {visibles.map((q) => {
            const { k, n } = compte(Object.values(q.cases));
            const ici = ouverte === q.id;
            return (
              <tbody key={q.id} class={ici ? "ouverte" : undefined}>
                <tr class={q.active ? "question" : "question ancienne"}>
                  <th scope="row"><button type="button" aria-expanded={ici} onClick={() => setOuverte(ici ? null : q.id)}><Icone nom="chevron" /><span>{typo(q.texte)}</span></button><span>{[NOMS_ETAPES[q.profil.etape], `intention ${q.profil.intention}`, q.profil.marque === "sans" ? "" : nommerPortee(q.profil.marque, nom).toLowerCase().replace(nom.toLowerCase(), nom), q.theme, q.active ? "" : "plus suivie"].filter(Boolean).join(", ")}<span class="petit-ecran">{", "}{compter(q.distinctes, "fan-out")}</span></span></th>
                  {v.moteurs.map((m) => {
                    const c = q.cases[m];
                    return <td key={m}>{c ? <span class="case-traits"><Traits traits={c.traits} place={place} libelle={phraseCase(FICHES[m].nom, c)} />{c.n > c.traits.length && <span>{c.nomme} sur {c.n}</span>}</span> : <span>Pas encore</span>}</td>;
                  })}
                  <td class="chiffre" title={q.reponses > 0 ? `${decimal(q.lancees / q.reponses)} par réponse` : undefined}><strong>{nombre(q.distinctes)}</strong></td>
                  <td class="total">{n > 0 && <><strong>{taux(k, n)}</strong><span>{k} sur {n}</span></>}</td>
                </tr>
                {ici && <tr class="depliee"><td colSpan={colonnes}><Detail site={site} question={q.id} moteurs={v.moteurs} releve={releve} /></td></tr>}
              </tbody>
            );
          })}
        </table>
      )}
      <Legende />
    </section>
    </>
  );
}

// Par recherche

const MONTREES = 25;

function ParRecherche({ v, site, moteur, cherche }: { v: VueRecherches; site: string; moteur: FiltreMoteur; cherche: string }) {
  const [touche, setTouche] = useState<string | null>(null);
  const [tout, setTout] = useState(false);
  const lues = useMemo(() => {
    const texteDe = new Map(v.questions.map((q) => [q.id, q.texte]));
    const parTexte = new Map<string, { texte: string; n: number; cite: number; moteurs: Set<MoteurId>; questions: Set<string> }>();
    for (const l of v.lignes) {
      const cle = sansAccent(l.texte);
      const r = parTexte.get(cle) ?? { texte: l.texte, n: 0, cite: 0, moteurs: new Set<MoteurId>(), questions: new Set<string>() };
      r.n += l.n;
      r.cite += l.cite;
      r.moteurs.add(l.moteur);
      r.questions.add(l.question);
      parTexte.set(cle, r);
    }
    const recherches = [...parTexte.values()].sort((a, b) => b.n - a.n || b.questions.size - a.questions.size || (a.texte < b.texte ? -1 : 1));
    return {
      recherches,
      // Le nombre affiché est celui que la liste montrera une fois le mot choisi.
      mots: compterMots(v.lignes.map((l) => ({ texte: l.texte, n: l.n, connus: texteDe.get(l.question) ?? "" }))).filter((m) => m.n > 1).slice(0, 24)
        .map((m) => ({ ...m, n: recherches.filter((r) => contientMot(r.texte, m.cle)).reduce((t, r) => t + r.n, 0) })).sort((a, b) => b.n - a.n),
      annee: recherches.filter((r) => contientAnnee(r.texte)).length,
      marque: recherches.filter((r) => trouver(r.texte, v.marques).length > 0).length,
    };
  }, [v]);
  const { recherches, mots, annee, marque } = lues;
  // Un filtre peut faire disparaître le mot choisi : il ne retient alors plus rien.
  const mot = mots.find((m) => m.cle === touche)?.cle ?? null;
  const voulu = sansAccent(cherche.trim());
  const choisies = recherches.filter((r) => (!mot || contientMot(r.texte, mot)) && (!voulu || sansAccent(r.texte).includes(voulu)));
  const visibles = tout ? choisies : choisies.slice(0, MONTREES);
  if (recherches.length === 0) return <p class="discret">{retient(moteur, "gemini") ? "Aucune recherche relevée sur la période. Gemini répond sans chercher sur le web tant que l'option est coupée dans Réglages." : "Aucune recherche relevée sur la période"}</p>;
  return (
    <>
      {mots.length > 0 && (
        <section class="bloc">
          <h2>Mots ajoutés par les moteurs</h2>
          <p class="aide">Absents de la question posée, présents dans la recherche. Sur {compter(recherches.length, "recherche différente", "recherches différentes")}, {annee === 0 ? "aucune ne contient d'année" : `${nombre(annee)} ${annee < 2 ? "contient" : "contiennent"} une année`} et {marque === 0 ? "aucune ne nomme une marque suivie" : `${nombre(marque)} ${marque < 2 ? "nomme" : "nomment"} une marque suivie`}.</p>
          <ul class="mots">{mots.map((m) => <li key={m.cle}><button type="button" aria-pressed={mot === m.cle} onClick={() => setTouche(mot === m.cle ? null : m.cle)}>{m.mot} <span>{m.n}</span></button></li>)}</ul>
        </section>
      )}
      <section class="bloc">
        <h2>{mot ? `${compter(choisies.length, "recherche différente", "recherches différentes")} avec "${mots.find((m) => m.cle === mot)?.mot}", ${choisies.reduce((t, r) => t + r.n, 0) < 2 ? "lancée une fois" : `lancées ${nombre(choisies.reduce((t, r) => t + r.n, 0))} fois`}` : compter(choisies.length, "recherche différente", "recherches différentes")}</h2>
        {choisies.length === 0 ? <p class="discret">Aucune recherche ne contient ces mots</p> : (
          <table class="liste" style={{ "--colonnes": 3 }}>
            <thead><tr><th scope="col">Recherche</th><th scope="col" class="grand-ecran">Moteurs</th><th scope="col" class="droite">Réponses</th><th scope="col" class="droite">Questions</th><th scope="col" class="droite">Client cité</th></tr></thead>
            <tbody>{visibles.map((r) => {
              const seule = r.questions.size === 1 ? v.questions.find((q) => r.questions.has(q.id)) : undefined;
              return (
                <tr key={r.texte}>
                  <td class="principal">{r.texte}{seule && <span class="discret origine"><Lien vers={`/clients/${site}/questions/${seule.id}`}>{typo(seule.texte)}</Lien></span>}</td>
                  <td class="grand-ecran"><NomsMoteurs moteurs={MOTEURS.filter((m) => r.moteurs.has(m))} /></td>
                  <td class="droite">{r.n}</td><td class="droite">{r.questions.size}</td>
                  <td class="droite">{r.cite > 0 ? `${r.cite} sur ${r.n}` : <span class="discret">Jamais</span>}</td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
        {visibles.length < choisies.length && <button type="button" class="lien" onClick={() => setTout(true)}>Voir les {nombre(choisies.length)} recherches</button>}
        {v.coupee && <p class="discret note">Sur cette période, la liste garde les recherches les plus fréquentes</p>}
      </section>
    </>
  );
}

type VueQuestions = "question" | "recherche";
/** Ce qu'on demande aux moteurs, ce qu'ils cherchent sur le web, ce qu'ils disent du client. `choisir` manque depuis l'onglet des phrases, qui a sa propre adresse. */
export function VuesRecherches({ id, ici, choisir }: { id: string; ici: VueQuestions | "verbatims"; choisir?: (vue: VueQuestions) => void }) {
  const vue = (valeur: VueQuestions, nom: string) => (choisir
    ? <button type="button" aria-pressed={ici === valeur} onClick={() => choisir(valeur)}>{nom}</button>
    : <Lien vers={`/clients/${id}/questions`} onClick={() => retenir(`vue-recherches:${id}`, valeur)}>{nom}</Lien>);
  return (
    <nav class="choix vues" aria-label="Query fan-outs">
      {vue("question", "Par question")}{vue("recherche", "Par recherche")}
      <Lien vers={`/clients/${id}/verbatims`} aria-current={ici === "verbatims" ? "page" : undefined}>Verbatims</Lien>
    </nav>
  );
}

export function PageRecherches({ id }: { id: string }) {
  const site = useSite(id);
  const { filtres, changer, adresse } = useFiltres(id);
  const [vue, setVue] = useRetenu<VueQuestions>(`vue-recherches:${id}`, "question");
  const [cherche, setCherche] = useState("");
  const ressource = useDonnees<VueRecherches>(`/api/clients/${id}/recherches?${adresse}`, true);
  useTitre(`Query fan-outs, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Query fan-outs" />
      <VuesRecherches id={id} ici={vue} choisir={setVue} />
      <BarreFiltres site={id} filtres={filtres} changer={changer}>
        <input class="cherche" type="search" placeholder="Rechercher" aria-label={vue === "question" ? "Rechercher une question" : "Rechercher dans les recherches"} value={cherche} onInput={(e) => setCherche(e.currentTarget.value)} />
      </BarreFiltres>
      <Attendre ressource={ressource} lignes={8}>{(v) => v.n === 0 ? <div class="vide"><p>Aucune réponse sur la période</p></div>
        : <><Coupure depuis={v.depuis} />{vue === "question" ? <ParQuestion v={v} site={id} nom={v.client.nom} releve={releveLu(filtres.periode)} cherche={cherche} /> : <ParRecherche v={v} site={id} moteur={filtres.moteur} cherche={cherche} />}</>}</Attendre>
    </>
  );
}
