// Le terrain : qui tient chaque question chez chaque moteur, ce que le dernier relevé a changé et ce que le prochain peut décider.

import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { anciennete, positionDe } from "../../commun/jeu.ts";
import { FICHES, MOTEURS } from "../../commun/moteurs.ts";
import type { CaseTerrain, DetailQuestion, Manche, VueTerrain, VueTrophees } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, Dialogue, Formulaire, Selection, useAnnonce, useTitre } from "../composants/base.tsx";
import { aller, EnteteSite, useSession } from "../composants/cadre.tsx";
import { avecLogos, NomMoteur } from "../composants/moteur.tsx";
import { casesChangees, estFace, Pion, Plateau, POSITIONS, REGLES } from "../composants/plateau.tsx";
import { surligner } from "../composants/texte.tsx";
import { Trace } from "../composants/trace.tsx";
import { Traits } from "../composants/traits.tsx";
import { LigneTrophee } from "../composants/trophee.tsx";
import { retenir, useFiltres, useSite } from "../filtres.tsx";
import { clore, compter, dateCourte, dateLongue, datePleine, enumerer, nombre, typo } from "../format.ts";
import { avancer, dejaVue, enjeux, nommerTrophee, noterVue, phrasePalier, raconterManche } from "../jeu.ts";
import { Lien } from "../routeur.tsx";

/** Terrain et trophées se partagent un onglet. */
export const VuesTerrain = ({ id, ici }: { id: string; ici: "plateau" | "trophees" }) => (
  <nav class="choix vues" aria-label="Terrain">
    <Lien vers={`/clients/${id}/terrain`} aria-current={ici === "plateau" ? "page" : undefined}>Plateau</Lien>
    <Lien vers={`/clients/${id}/trophees`} aria-current={ici === "trophees" ? "page" : undefined}>Trophées</Lien>
  </nav>
);

/** Une colonne par relevé : cases acquises en plein, cases à confirmer en clair. */
function Histoire({ manches }: { manches: Manche[] }) {
  if (manches.length < 2) return null;
  const haut = Math.max(...manches.map((m) => m.cases));
  const premiere = manches[0]!;
  const derniere = manches.at(-1)!;
  return (
    <section class="bloc carte">
      <h2>Relevé après relevé</h2>
      <ol class="colonnes" style={{ "--n": manches.length }}>{manches.map((m) => (
        <li key={m.releve} title={`${dateLongue(m.date)} : ${m.tenues} sur ${m.cases}`}>
          <strong>{m.tenues}</strong>
          <span class="colonne-pleine" style={{ height: `${(m.cases / haut) * 120}px` }}><span class="acquise" style={{ height: `${(m.tenues / m.cases) * 100}%` }} /><span class="attendue" style={{ height: `${(m.aConfirmer / m.cases) * 100}%` }} /></span>
          <span class="discret">{dateCourte(m.date)}</span>
        </li>
      ))}</ol>
      <p class="discret note">Cases acquises après chaque relevé, de {premiere.tenues} sur {premiere.cases} à {derniere.tenues} sur {derniere.cases}. En clair, celles qui attendaient une confirmation</p>
    </section>
  );
}

/** L'objectif que l'agence se fixe : un nombre de cases et une date. */
function Objectif({ v, agence, recharger }: { v: VueTerrain; agence: boolean; recharger: () => Promise<void> }) {
  const [ouvert, setOuvert] = useState(false);
  const manche = v.manches.at(-1)!;
  const { objectif } = v;
  if (!objectif && !agence) return null;
  const reste = objectif ? objectif.echeance - Date.now() : 0;
  return (
    <div class="objectif">
      {objectif ? (
        <>
          <p><strong>{nombre(objectif.cible)}</strong> {objectif.cible < 2 ? "case visée" : "cases visées"} {reste > 0 ? "d'ici le" : "pour le"} {datePleine(objectif.echeance)}</p>
          <span class="piste" role="img" aria-label={`${compter(manche.tenues, "case")} sur ${objectif.cible}, ${objectif.depart} au départ`}>
            <span class="faite" style={{ width: `${Math.min(100, (manche.tenues / objectif.cible) * 100)}%` }} />
            <span class="repere" style={{ left: `${Math.min(100, (objectif.depart / objectif.cible) * 100)}%` }} />
          </span>
          <p class="discret">{objectif.atteint !== null ? `${clore(`Atteint le ${dateCourte(objectif.atteint)}`)} ` : reste > 0 ? `Il en manque ${nombre(Math.max(0, objectif.cible - manche.tenues))}. ` : "Date passée. "}Départ : {nombre(objectif.depart)}, le {dateCourte(objectif.cree)}</p>
        </>
      ) : <p class="discret">Aucun objectif fixé</p>}
      {agence && <button type="button" class="lien" onClick={() => setOuvert(true)}>{objectif ? "Changer l'objectif" : "Fixer un objectif"}</button>}
      {ouvert && <ChoisirObjectif v={v} manche={manche} fermer={() => setOuvert(false)} recharger={recharger} />}
    </div>
  );
}

const JOUR = 86_400_000;
function ChoisirObjectif({ v, manche, fermer, recharger }: { v: VueTerrain; manche: Manche; fermer: () => void; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  // Un objectif en cours s'ouvre tel qu'il est : valider sans rien toucher ne doit rien changer.
  const actuel = v.objectif && v.objectif.atteint === null && v.objectif.echeance > Date.now() + JOUR ? v.objectif : null;
  const [cible, setCible] = useState(String(actuel && actuel.cible > manche.tenues ? actuel.cible : Math.min(manche.cases, manche.tenues + Math.max(2, Math.round(manche.cases / 8)))));
  const [jours, setJours] = useState(actuel ? "0" : "90");
  const poser = useAction(async () => {
    await envoyer("POST", `/api/clients/${v.client.id}/objectif`, { cible: Number(cible), echeance: jours === "0" ? actuel!.echeance : Date.now() + Number(jours) * JOUR });
    await recharger();
    annoncer("Objectif fixé");
    fermer();
  });
  const retirer = useAction(async () => { await envoyer("DELETE", `/api/clients/${v.client.id}/objectif`); await recharger(); annoncer("Objectif retiré"); fermer(); });
  const retrait = v.objectif && <Bouton variante="lien" enCours={retirer.enCours} onClick={() => void retirer.lancer()}>Retirer l'objectif</Bouton>;
  const cibles = Array.from({ length: manche.cases - manche.tenues }, (_, i) => manche.tenues + i + 1);
  return (
    <Dialogue titre="Objectif" onFermer={fermer}>
      {cibles.length === 0 ? <><p>Toutes les cases sont acquises. Ajoutez des questions dans la fiche pour agrandir le terrain.</p>{retirer.erreur && <Avis type="erreur">{retirer.erreur}</Avis>}{retrait && <div class="actions">{retrait}</div>}</> : (
        <Formulaire onEnvoi={() => void poser.lancer()}>
          <p class="aide">{compter(manche.tenues, "case acquise", "cases acquises")} sur {manche.cases} aujourd'hui. Une case demande deux relevés pour compter : laissez-leur le temps d'arriver.</p>
          <div class="rangee">
            <Selection libelle="Cases à tenir" valeur={cible} onChange={setCible} options={cibles.map((n): [string, string] => [String(n), String(n)])} />
            <Selection libelle="Échéance" valeur={jours} onChange={setJours} options={[...(actuel ? [["0", `Le ${datePleine(actuel.echeance)}`] as [string, string]] : []), ["30", "Dans un mois"], ["60", "Dans deux mois"], ["90", "Dans trois mois"], ["180", "Dans six mois"], ["365", "Dans un an"]]} />
          </div>
          {(poser.erreur ?? retirer.erreur) && <Avis type="erreur">{poser.erreur ?? retirer.erreur}</Avis>}
          <div class="actions">
            <Bouton type="submit" variante="principal" enCours={poser.enCours}>Fixer l'objectif</Bouton>
            {retrait}
          </div>
        </Formulaire>
      )}
    </Dialogue>
  );
}

/** Les carrés se lisent aussi en mots : d'où la case part, où elle en est. */
function resumerPasse(v: VueTerrain, c: CaseTerrain): string {
  const [premier, dernier] = [[...c.passe].findIndex((lettre) => lettre !== "."), [...c.passe].findLastIndex((lettre) => lettre !== ".")];
  const dire = (i: number): string => `Le ${dateCourte(v.manches[i]!.date)} : ${POSITIONS[positionDe(c.passe.slice(0, i + 1))].toLowerCase()}`;
  return premier === dernier ? clore(dire(premier)) : `${clore(dire(premier))} ${clore(dire(dernier))}`;
}

/** Ce qu'une case a dans le ventre : son histoire, la phrase du moteur, et ce que l'on peut faire. */
function DetailCase({ v, c, agence, fermer }: { v: VueTerrain; c: CaseTerrain; agence: boolean; fermer: () => void }) {
  const question = v.questions.find((q) => q.id === c.question)!;
  const rival = c.rival && v.marques.find((m) => m.id === c.rival!.id);
  const autres = v.marques.filter((m) => c.rivaux.includes(m.id) && m.id !== rival?.id).map((m) => m.nom);
  const position = positionDe(c.passe);
  // Une case tenue n'a rien à demander, une case gagnée au dernier relevé attend sa confirmation.
  const aTravailler = position === "libre" || position === "adverse" || position === "disputee";
  const detail = useDonnees<DetailQuestion>(`/api/clients/${v.client.id}/questions/${c.question}?releve=${v.manches.at(-1)!.releve}`, true);
  const mission = v.missions.find((m) => m.question === c.question);
  const depuis = anciennete(c.passe);
  const nom = FICHES[c.moteur].nom;
  const constat: Record<typeof position, string> = {
    tenue: `Tenue depuis ${compter(depuis, "relevé")}.`,
    a_defendre: "Acquise, mais le dernier relevé ne la donne plus à la marque. Si le prochain dit la même chose, elle est perdue.",
    a_confirmer: "Gagnée au dernier relevé. Le prochain dira si elle est acquise.",
    disputee: `La marque est nommée, moins souvent que ${rival?.nom ?? "ce concurrent"}.`,
    adverse: `La marque n'est pas nommée. ${rival?.nom ?? "Ce concurrent"} l'est.`,
    libre: "Aucune marque suivie ne s'impose : la place est à prendre.",
  };
  return (
    <Dialogue titre={avecLogos(`${POSITIONS[position]}, chez ${nom}`)} onFermer={fermer}>
      <p class="question-visee">{typo(question.texte)}</p>
      <p>{constat[position]}{autres.length > 0 && ` ${enumerer(autres)} ${autres.length < 2 ? "passe" : "passent"} aussi la moitié.`}</p>
      <div class="face-a-face">
        {c.n === 0 && <p>{nom} n'a pas répondu à ce relevé. La case garde sa position jusqu'au prochain.</p>}
        {c.n > 0 && <div><Traits traits={c.traits} libelle={`Marque nommée dans ${compter(c.nomme, "réponse")} sur ${c.n}`} /><p><strong>{nombre(c.nomme)}</strong> sur {nombre(c.n)}<span>{v.client.nom}</span></p></div>}
        {rival && c.n > 0 && <div><p><strong>{nombre(c.rival!.n)}</strong> sur {nombre(c.n)}<span>{rival.nom}</span></p></div>}
      </div>
      <h3>Les derniers relevés</h3>
      <ol class="passe">{v.manches.map((m, i) => c.passe[i] === "." ? <li key={m.releve} class="absente" title={`${dateLongue(m.date)} : pas de réponse`} />
        : <li key={m.releve} title={`${dateLongue(m.date)} : ${POSITIONS[positionDe(c.passe.slice(0, i + 1))].toLowerCase()}`}><Pion position={positionDe(c.passe.slice(0, i + 1))} /></li>)}</ol>
      {v.manches.length > 1 && /[^.]/.test(c.passe) && <p class="discret">{resumerPasse(v, c)}</p>}
      {c.n > 0 && <Attendre ressource={detail} lignes={2}>{(d) => {
        const siennes = d.reponses.filter((r) => r.moteur === c.moteur);
        const choisie = siennes.find((r) => r.nomme && r.extrait);
        return choisie ? <blockquote>{surligner(typo(choisie.extrait!), { marques: d.marques.filter((m) => m.estClient) })}</blockquote> : <p class="discret">{c.nomme > 0 ? "Le texte de ces réponses n'est plus gardé" : c.n === 1 ? "La seule réponse reçue ne nomme pas la marque" : `Aucune des ${c.n} réponses ne nomme la marque`}</p>;
      }}</Attendre>}
      <div class="actions">
        {agence && aTravailler && !mission && <Bouton variante="principal" onClick={() => { retenir(`piste:${v.client.id}`, `question:${c.question}`); fermer(); aller(`/clients/${v.client.id}/missions`); }}>En faire une mission</Bouton>}
        {agence && mission && <Lien class="lien" vers={`/clients/${v.client.id}/missions`} onClick={fermer}>{mission.statut === "en_cours" ? "Une mission est en cours" : "Une mission est en cours de mesure"}</Lien>}
        <Lien class="lien" vers={`/clients/${v.client.id}/questions/${c.question}`} onClick={fermer}>Lire les réponses</Lien>
      </div>
    </Dialogue>
  );
}

/** Le tableau de marque : le tracé, le compte, et ce qui a bougé. `recul` montre d'où l'on vient avant de montrer où l'on est. */
function Marque({ v, recul, neuf, revoir, children }: { v: VueTerrain; recul: boolean; neuf: boolean; revoir: () => void; children: ComponentChildren }) {
  const manche = v.manches.at(-1)!;
  const avancee = useMemo(() => avancer(v.cases, recul ? 1 : 0), [v, recul]);
  const actuelle = avancer(v.cases);
  const attendus = enjeux(manche);
  return (
    <section class="tableau-de-marque">
      <Trace avancee={avancee} taille={176} muet />
      <div class="compte">
        <p class="grand-compte"><strong>{nombre(manche.tenues)}</strong> {manche.tenues < 2 ? "case acquise" : "cases acquises"} sur {nombre(manche.cases)}</p>
        <p>{phrasePalier(manche)}</p>
        <ul class="branches">{MOTEURS.flatMap((m) => (actuelle[m] ? [<li key={m}><NomMoteur moteur={m} /><span>{actuelle[m].tenues} sur {actuelle[m].cases}</span></li>] : []))}</ul>
      </div>
      <div class="nouvelles">
        <h2>{neuf ? "Nouveau relevé" : "Dernier relevé"}</h2>
        <p>{dateLongue(manche.date).replace(/^./, (l) => l.toUpperCase())} : {v.manches.length < 2 ? `première manche. ${compter(manche.aConfirmer, "case")} à confirmer, aucune n'est encore acquise` : raconterManche(manche)}. {casesChangees(v).length > 0 && <button type="button" class="lien" onClick={revoir}>Revoir</button>}</p>
        {attendus && <p>{v.prochain ? `Prochain relevé le ${dateCourte(v.prochain)}` : "Au prochain relevé"} : {attendus}.</p>}
        {v.trophees.length > 0 && <p>{v.trophees.length < 2 ? "Trophée gagné" : "Trophées gagnés"} : {enumerer(v.trophees.map(nommerTrophee))}.</p>}
        {children}
      </div>
    </section>
  );
}

/** Les trophées du dernier relevé, avec leur phrase. */
function Nouveaux({ v, devoiler }: { v: VueTerrain; devoiler: boolean }) {
  const ressource = useDonnees<VueTrophees>(`/api/clients/${v.client.id}/trophees`, true);
  const ids = new Set(v.trophees.map((t) => t.id));
  const siens = ressource.donnees?.gagnes.filter((t) => ids.has(t.id)) ?? [];
  if (siens.length === 0) return null;
  return (
    <section class="bloc">
      <h2>{siens.length < 2 ? "Trophée gagné à ce relevé" : "Trophées gagnés à ce relevé"}</h2>
      <ul class="trophees">{siens.map((t, i) => <LigneTrophee key={t.id} t={t} v={ressource.donnees!} rang={devoiler ? i : undefined} />)}</ul>
    </section>
  );
}

function Contenu({ v, agence, recharger }: { v: VueTerrain; agence: boolean; recharger: () => Promise<void> }) {
  const { filtres, changer } = useFiltres(v.client.id);
  const [face, setFace] = useState("");
  const [choisie, setChoisie] = useState<CaseTerrain | null>(null);
  const manche = v.manches.at(-1)!;
  const [neuf] = useState(() => !dejaVue(v.client.id, manche.releve) && v.manches.length > 1);
  // Le tracé part de la manche d'avant, puis avance. Le plateau attend d'être à l'écran pour retourner ses cases.
  const [recul, setRecul] = useState(neuf);
  // Sans animation, l'état d'avant ne ferait qu'un éclair : on montre directement le résultat.
  const calme = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [devoile, setDevoile] = useState(neuf && !calme ? 1 : 0);
  const [attend, setAttend] = useState(neuf && !calme);
  const plateau = useRef<HTMLDivElement>(null);
  useEffect(() => {
    noterVue(v.client.id, manche.releve);
    if (!neuf) return;
    const depart = setTimeout(() => setRecul(false), 500);
    // La première case qui a changé donne le départ, quand elle arrive à l'écran.
    const premiere = plateau.current!.querySelector("[data-change]");
    const guetteur = new IntersectionObserver(([vu]) => {
      if (!vu?.isIntersecting) return;
      setAttend(false);
      guetteur.disconnect();
    }, { threshold: 0.5 });
    if (premiere) guetteur.observe(premiere);
    else setAttend(false);
    return () => { clearTimeout(depart); guetteur.disconnect(); };
  }, []);
  const revoir = (): void => {
    setRecul(true);
    setTimeout(() => setRecul(false), 300);
    setAttend(false);
    setDevoile((n) => n + 1);
    plateau.current?.scrollIntoView({ block: "start", behavior: calme ? "auto" : "smooth" });
  };
  const themes = [...new Set(v.questions.map((q) => q.theme ?? ""))];
  const theme = filtres.theme !== null && themes.includes(filtres.theme) ? filtres.theme : null;
  const rivaux = v.marques.filter((m) => !m.estClient && v.cases.some((c) => estFace(c, m.id)));
  return (
    <>
      <Marque v={v} recul={recul} neuf={neuf} revoir={revoir}><Objectif v={v} agence={agence} recharger={recharger} /></Marque>
      <section class="bloc" ref={plateau}>
        <header class="sous-entete">
          <h2>Qui tient quoi</h2>
          {themes.length > 1 && <Selection discret libelle="Catégorie" valeur={theme === null ? "*" : `=${theme}`} onChange={(t) => { setAttend(false); changer({ theme: t === "*" ? null : t.slice(1) }); }} options={[["*", "Toutes les catégories"], ...themes.map((t): [string, string] => [`=${t}`, t || "En cours de classement"])]} />}
          {rivaux.length > 0 && <Selection discret libelle="Face à" valeur={face} onChange={(f) => { setAttend(false); setFace(f); }} options={[["", "Face à tous"], ...rivaux.map((m): [string, string] => [m.id, `Face à ${m.nom}`])]} />}
        </header>
        <ul class="legende-terrain">{REGLES.map(([position]) => <li key={position}><Pion position={position} />{position === "adverse" ? "Prise par un concurrent" : POSITIONS[position]}</li>)}</ul>
        {/* La clé ne change qu'à "Revoir", pour relancer l'animation : au premier passage, le clavier garde sa place. */}
        <Plateau key={devoile} v={v} theme={theme} face={face || null} devoile={devoile > 0} attend={attend} choisir={(c) => { setAttend(false); setChoisie(c); }} />
        <details class="regles">
          <summary>Comment une case se gagne</summary>
          <dl>{REGLES.map(([position, regle]) => <div key={position}><dt>{POSITIONS[position]}</dt><dd>{regle}</dd></div>)}</dl>
          <p class="aide">Avec quelques réponses par case, un relevé seul peut se tromper. Deux relevés d'accord en décident, et deux relevés du même jour ne comptent que pour un : en payer un de plus ne confirme rien.</p>
        </details>
      </section>
      {v.trophees.length > 0 && <Nouveaux v={v} devoiler={neuf} />}
      <Histoire manches={v.manches} />
      {choisie && <DetailCase v={v} c={choisie} agence={agence} fermer={() => setChoisie(null)} />}
    </>
  );
}

export function PageTerrain({ id }: { id: string }) {
  const { moi } = useSession();
  const site = useSite(id);
  const ressource = useDonnees<VueTerrain>(`/api/clients/${id}/terrain`, true);
  const agence = moi.role !== "client";
  useTitre(`Terrain, ${site?.nom ?? ""}`);
  // Un relevé vient de finir : le terrain se remplit dans les minutes qui suivent.
  const attente = ressource.donnees?.enAttente ?? false;
  useEffect(() => {
    if (!attente) return;
    const minuterie = setInterval(() => { if (!document.hidden) void ressource.recharger(); }, 15_000);
    return () => clearInterval(minuterie);
  }, [attente, ressource.recharger]);
  return (
    <>
      <EnteteSite id={id} titre="Terrain" />
      <VuesTerrain id={id} ici="plateau" />
      <Attendre ressource={ressource} lignes={8}>{(v) => v.manches.length === 0 ? (
        <div class="vide">
          <h2>{v.enAttente ? "Le terrain se prépare" : "Le terrain attend son premier relevé"}</h2>
          <p>{v.enAttente ? "Les réponses sont là. Leur lecture finit dans quelques minutes, cette page se mettra à jour." : "Chaque question chez chaque moteur devient une case. Le premier relevé dira qui s'y trouve, le deuxième qui la tient."}</p>
          {!v.enAttente && <Lien class="lien" vers={`/clients/${id}`}>Ouvrir l'aperçu</Lien>}
        </div>
      ) : <>{v.enAttente && <p class="discret coupure">Le terrain se met à jour, quelques minutes suffisent</p>}<Contenu key={v.manches.at(-1)!.releve} v={v} agence={agence} recharger={ressource.recharger} /></>}</Attendre>
    </>
  );
}
