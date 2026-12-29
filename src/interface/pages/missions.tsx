// Les missions : une piste tirée du dernier relevé, un travail fait par quelqu'un, puis la mesure d'avant et d'après.
// Réservé à l'agence. Rien n'est compté par personne : le prénom dit seulement à qui parler.

import { useEffect, useRef, useState } from "preact/hooks";
import { GENRES_MISSION, MISSION, type GenreMission } from "../../commun/jeu.ts";
import { auDessus, compte } from "../../commun/mesure.ts";
import { genreDe, NOMS_GENRES } from "../../commun/typologie.ts";
import type { MesureMission, Mission, Piste, VueMissions } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, Champ, Confirmer, Dialogue, Formulaire, useAnnonce, useTitre } from "../composants/base.tsx";
import { EnteteSite, useSession } from "../composants/cadre.tsx";
import { LienExterne } from "../composants/texte.tsx";
import { Traits } from "../composants/traits.tsx";
import { retenir, usePasse, useRetenu, useSite } from "../filtres.tsx";
import { clore, compter, dateCourte, nombre, taux, typo } from "../format.ts";
import { conseiller, GENRES, intituler, justifier } from "../jeu.ts";
import { Lien } from "../routeur.tsx";
import { Pages } from "./sources.tsx";

/** Une manche où la source ou la question manque ne compte ni pour ni contre, ni ici ni dans le décompte du serveur. */
const utiles = (m: Mission): MesureMission[] => m.mesures.filter((x) => (m.genre === "acces" ? x.n > 0 : compte(m.depart, x)));
const VIDES: Record<GenreMission, string> = {
  question: "Question pas posée à ce relevé", site: "Site pas cité à ce relevé", page: "Page pas ouverte à ce relevé", acces: "Pas encore vérifié",
};
/** Ce que compte chaque genre. */
const UNITES: Record<GenreMission, string> = {
  question: "Réponses qui nomment la marque", site: "Réponses qui citent ce site et nomment la marque", page: "Réponses qui citent la page, sur celles qui l'ouvrent", acces: "Robots admis",
};

function Mesure({ titre, m, genre }: { titre: string; m: MesureMission; genre: GenreMission }) {
  return (
    <div>
      <dt>{titre}</dt>
      <dd>{m.traits && <Traits petit traits={m.traits} libelle={`${m.k} sur ${m.n}`} />}{m.n > 0 ? <p><strong>{nombre(m.k)}</strong> sur {nombre(m.n)}{m.cases && <span class="discret">{compter(m.cases[0], "case menée", "cases menées")} sur {m.cases[1]}</span>}</p> : <p>{VIDES[genre]}</p>}</dd>
    </div>
  );
}

/** Où en est la mesure, et ce qu'elle attend. */
function dire(m: Mission, prochain: number | null): string {
  const suite = prochain ? `Le relevé du ${dateCourte(prochain)}` : "Le prochain relevé";
  if (m.statut === "en_cours") return m.par ? `Prise par ${m.par} le ${dateCourte(m.cree)}` : `Prise le ${dateCourte(m.cree)}`;
  if (m.statut === "gagnee") return `Gagnée le ${dateCourte(m.clos!)}${m.genre === "acces" ? "" : ", après deux relevés de suite nettement au-dessus du départ"}`;
  if (m.statut === "sans_effet") return `Close le ${dateCourte(m.clos!)} : ${MISSION.essais} relevés sans progrès confirmé`;
  if (m.statut === "abandonnee") return `Abandonnée le ${dateCourte(m.clos ?? m.cree)}`;
  if (m.genre === "acces") return "La prochaine vérification de robots.txt le confirmera";
  const mesures = utiles(m);
  const derniere = mesures.at(-1);
  if (!derniere) return `${clore(`En ligne le ${dateCourte(m.fait!)}`)} ${suite} donnera la première mesure`;
  return auDessus(m.depart, derniere) ? `Au-dessus du départ. ${suite} dira si l'écart tient` : `Pas encore de progrès, ${compter(mesures.length, "mesure")} sur ${MISSION.essais}`;
}

function LigneMission({ m, v, recharger }: { m: Mission; v: VueMissions; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  const titre = useRef<HTMLHeadingElement>(null);
  const [confirme, setConfirme] = useState<"reprendre" | "abandonner" | null>(null);
  const agir = useAction(async (action: "faite" | "reprendre" | "abandonner") => {
    await envoyer("PATCH", `/api/clients/${v.client.id}/missions/${m.id}`, { action });
    await recharger();
    setConfirme(null);
    // Le bouton touché vient de disparaître : le clavier reste sur la mission.
    titre.current?.focus();
    annoncer({ faite: "Noté. Les prochains relevés mesureront la suite", reprendre: "Mission reprise, avec un nouveau départ", abandonner: "Mission abandonnée" }[action]);
  });
  const derniere = utiles(m).at(-1);
  const temoin = derniere?.temoin && m.depart.temoin;
  // Des mesures déjà prises se perdent : on le demande avant.
  const demander = (action: "reprendre" | "abandonner"): void => { if (m.statut === "a_verifier" && derniere) setConfirme(action); else void agir.lancer(action); };
  return (
    <li class="mission">
      <div>
        <h3 id={`mission-${m.id}`} ref={titre} tabIndex={-1}>{typo(m.titre)}</h3>
        <p class="discret">{dire(m, v.prochain)}</p>
        {m.note && <p>{m.note}</p>}
        <p class="discret">{m.question ? <Lien vers={`/clients/${v.client.id}/questions/${m.question.id}`}>{typo(m.titre) === typo(m.question.texte) ? "Lire les réponses à cette question" : typo(m.question.texte)}</Lien>
          : m.url ? <LienExterne url={m.url}>{m.url.replace(/^https?:\/\//, "")}</LienExterne> : m.domaine ? <LienExterne url={`https://${m.domaine}/`}>{m.domaine}</LienExterne> : <Lien vers={`/clients/${v.client.id}/robots`}>Voir l'accès des IA</Lien>}</p>
      </div>
      <div class="mesures">
        <p>{UNITES[m.genre]}</p>
        <dl><Mesure titre={`Départ, ${dateCourte(m.depart.date)}`} m={m.depart} genre={m.genre} />{derniere && <Mesure titre={dateCourte(derniere.date)} m={derniere} genre={m.genre} />}</dl>
        {temoin && derniere.temoin && <p class="discret">Pendant ce temps, sur les autres questions : {taux(...m.depart.temoin!)}, puis {taux(...derniere.temoin)}</p>}
      </div>
      {agir.erreur && <Avis type="erreur">{agir.erreur}</Avis>}
      <div class="actions">
        {m.statut === "en_cours" && <Bouton enCours={agir.enCours} onClick={() => void agir.lancer("faite")}>C'est en ligne</Bouton>}
        {(m.statut === "a_verifier" || m.statut === "sans_effet" || m.statut === "abandonnee") && <Bouton variante="lien" enCours={agir.enCours} onClick={() => demander("reprendre")}>Reprendre le travail</Bouton>}
        {(m.statut === "en_cours" || m.statut === "a_verifier") && <Bouton variante="lien" disabled={agir.enCours} onClick={() => demander("abandonner")}>Abandonner</Bouton>}
      </div>
      {confirme && (
        <Confirmer titre={confirme === "reprendre" ? "Reprendre le travail" : "Abandonner la mission"} action={confirme === "reprendre" ? "Reprendre" : "Abandonner"} onOui={() => void agir.lancer(confirme)} onFermer={() => setConfirme(null)} enCours={agir.enCours} erreur={agir.erreur}>
          <p>{confirme === "reprendre" ? "La mission repart du dernier relevé." : "La mission passe dans les terminées."} {utiles(m).length < 2 ? "La mesure déjà prise ne comptera plus." : `Les ${utiles(m).length} mesures déjà prises ne compteront plus.`}</p>
        </Confirmer>
      )}
    </li>
  );
}

/** Prendre une piste : ce qu'on sait, ce qu'on peut faire, un titre et une note. */
function Prendre({ p, v, fermer, recharger }: { p: Piste; v: VueMissions; fermer: () => void; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  const [titre, setTitre] = useState(() => intituler(p).slice(0, 140));
  const [note, setNote] = useState("");
  const prendre = useAction(async () => {
    const cible = p.genre === "question" ? { questionId: p.question!.id } : p.genre === "site" ? { domaine: p.domaine } : p.genre === "page" ? { url: p.url } : { moteur: p.moteurs[0] };
    const { id } = await envoyer<{ id: string }>("POST", `/api/clients/${v.client.id}/missions`, { genre: p.genre, titre, note: note || null, ...cible });
    await recharger();
    annoncer("Mission prise. Le départ est noté");
    fermer();
    requestAnimationFrame(() => document.getElementById(`mission-${id}`)?.focus());
  });
  return (
    <Dialogue titre={p.genre === "question" ? "Reprendre une question" : intituler(p)} onFermer={fermer}>
      {p.genre === "question" && <p class="question-visee">{intituler(p)}</p>}
      <p>{justifier(p)}</p>
      <h3>Par où commencer</h3>
      <ul class="conseils">{conseiller(p).map((c) => <li key={c}>{c}</li>)}</ul>
      {p.question && <p><Lien class="lien" vers={`/clients/${v.client.id}/questions/${p.question.id}`} onClick={() => { retenir(`moteur:${p.question!.id}`, p.moteurs[0]); fermer(); }}>Lire les réponses</Lien></p>}
      {p.genre === "site" && <div class="pages-citees"><h3>Pages citées</h3><Pages id={v.client.id} domaine={p.domaine!} filtres="periode=dernier&moteur=tous" /></div>}
      <Formulaire onEnvoi={() => void prendre.lancer()}>
        <Champ libelle="Titre" valeur={titre} onChange={setTitre} requis maxLength={140} />
        <Champ libelle="Note" valeur={note} onChange={setNote} lignes={2} maxLength={500} aide="Facultatif. Ce qui est prévu, avec qui, pour quand." />
        {prendre.erreur && <Avis type="erreur">{prendre.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={prendre.enCours}>Prendre la mission</Bouton><Bouton variante="lien" onClick={fermer}>Annuler</Bouton></div>
      </Formulaire>
    </Dialogue>
  );
}

const MONTREES = 6;
/** Toutes ensemble, les pistes alternent les genres : quatre sites d'affilée cacheraient la question à reprendre. */
function alterner(pistes: Piste[]): Piste[] {
  const parGenre = [...new Set(pistes.map((p) => p.genre))].map((g) => pistes.filter((p) => p.genre === g));
  return Array.from({ length: Math.max(0, ...parGenre.map((l) => l.length)) }, (_, i) => parGenre.flatMap((l) => l[i] ?? [])).flat();
}

function Pistes({ v, choisir }: { v: VueMissions; choisir: (p: Piste) => void }) {
  const [genre, setGenre] = useRetenu<GenreMission | "toutes">(`genre-piste:${v.client.id}`, "toutes");
  const [tout, setTout] = useState(false);
  const presents = GENRES_MISSION.filter((g) => v.pistes.some((p) => p.genre === g));
  const voulu = genre !== "toutes" && !presents.includes(genre) ? "toutes" : genre;
  const choisies = voulu === "toutes" ? alterner(v.pistes) : v.pistes.filter((p) => p.genre === voulu);
  const visibles = tout ? choisies : choisies.slice(0, MONTREES);
  return (
    <section class="bloc">
      <h2>À prendre</h2>
      {presents.length > 1 && (
        <div class="choix" role="group" aria-label="Genre de piste">
          {(["toutes", ...presents] as const).map((g) => <button key={g} type="button" aria-pressed={voulu === g} onClick={() => { setGenre(g); setTout(false); }}>{g === "toutes" ? "Toutes" : GENRES[g]}</button>)}
        </div>
      )}
      {v.pistes.length === 0 ? <p class="discret">{v.missions.length > 0 ? "Aucune autre piste pour l'instant" : "Aucune piste : la marque tient toutes ses cases, ou le premier relevé n'est pas encore lu"}</p> : (
        <ul class="pistes">{visibles.map((p) => (
          <li key={p.cle}>
            <button type="button" onClick={() => choisir(p)}>
              <span class="intitule">{intituler(p)}</span>
              <span class="enjeu"><strong>{nombre(p.enjeu)}</strong> {p.enjeu < 2 ? "case" : "cases"} en jeu</span>
              <span class="raison">{p.genre === "site" ? `${NOMS_GENRES[genreDe(p.domaine!, null)]}. ` : ""}{justifier(p)}</span>
            </button>
          </li>
        ))}</ul>
      )}
      {visibles.length < choisies.length && <button type="button" class="lien" onClick={() => setTout(true)}>Voir les {nombre(choisies.length)} pistes</button>}
    </section>
  );
}

export function PageMissions({ id }: { id: string }) {
  const site = useSite(id);
  const { clients } = useSession();
  const ressource = useDonnees<VueMissions>(`/api/clients/${id}/missions`, true);
  // Le plateau envoie ici avec une case déjà choisie.
  const [cle, setCle] = usePasse<string | null>(`piste:${id}`, null);
  const recharger = async (): Promise<void> => { await ressource.recharger(); void clients.recharger(); };
  // Une case peut n'avoir aucune piste : ses voisines attendent une confirmation, ou une mission la vise déjà.
  const [manque, setManque] = useState(false);
  const absente = cle !== null && ressource.donnees !== null && !ressource.enCours && !ressource.donnees.pistes.some((p) => p.cle === cle);
  useEffect(() => { if (absente) { setManque(true); setCle(null); } }, [absente]);
  useTitre(`Missions, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Missions" />
      <p class="chapeau">Prenez une piste, faites le travail, dites quand il est en ligne. Les relevés prévus mesurent la suite, sans appel en plus.</p>
      <Attendre ressource={ressource} lignes={8}>{(v) => {
        const ouvertes = v.missions.filter((m) => m.statut === "en_cours" || m.statut === "a_verifier");
        const closes = v.missions.filter((m) => !ouvertes.includes(m));
        const choisie = v.pistes.find((p) => p.cle === cle);
        return (
          <>
            {ouvertes.length > 0 && <section class="bloc"><h2>{compter(ouvertes.length, "mission ouverte", "missions ouvertes")}</h2><ul class="missions">{ouvertes.map((m) => <LigneMission key={m.id} m={m} v={v} recharger={recharger} />)}</ul></section>}
            {v.concurrents === 0 && <Avis>Sans concurrent suivi, seules les places libres se voient. Ajoutez-en dans la fiche, ou suivez une marque depuis l'onglet Concurrents.</Avis>}
            {manque && <Avis>Cette question n'a pas de piste pour l'instant : une mission la vise déjà, ou ses cases attendent une confirmation.</Avis>}
            <Pistes v={v} choisir={(p) => { setManque(false); setCle(p.cle); }} />
            {closes.length > 0 && (
              <section class="bloc">
                <h2>Terminées</h2>
                <ul class="missions">{closes.map((m) => <LigneMission key={m.id} m={m} v={v} recharger={recharger} />)}</ul>
                <p class="discret note">Un relevé mesure un avant et un après. Il ne dit pas que la mission en est la cause : comparez avec les autres questions</p>
              </section>
            )}
            {choisie && <Prendre key={choisie.cle} p={choisie} v={v} fermer={() => setCle(null)} recharger={recharger} />}
          </>
        );
      }}</Attendre>
    </>
  );
}
