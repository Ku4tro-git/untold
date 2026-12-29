import { useCallback, useMemo, useState } from "preact/hooks";
import type { Marque } from "../../commun/detection.ts";
import { FICHES, MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { DetailQuestion, Reponse } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, Champ, Confirmer, Dialogue, Formulaire, Selection, useAnnonce, useTitre } from "../composants/base.tsx";
import { aller, OngletsSite, provenance, Retour, useSession } from "../composants/cadre.tsx";
import { LienExterne, TexteReponse } from "../composants/texte.tsx";
import { Legende, Traits } from "../composants/traits.tsx";
import { useFiltres, usePasse } from "../filtres.tsx";
import { compter, dateCourte, dateHeure, phraseCase, typo } from "../format.ts";

const resumer = (r: Reponse): string => {
  if (r.nomme) return r.rang === 1 ? "nomme la marque en premier" : `nomme la marque, place ${r.rang}`;
  return r.cite ? "cite son site sans la nommer" : "ne nomme pas la marque";
};

type Reperees = { marques: Marque[]; autres: Set<string> };

function BlocReponse({ r, numero, d, reperees, ouvert, retirer }: { r: Reponse; numero: number; d: DetailQuestion; reperees: Reperees; ouvert: boolean; retirer?: () => void }) {
  const citees = r.sources.filter((s) => s.c);
  const consultees = r.sources.filter((s) => !s.c);
  // Sans recherche web, une adresse vient de la mémoire du modèle : elle peut être périmée ou inventée.
  const deMemoire = !r.recherche && citees.length > 0;
  const ligne = (s: Reponse["sources"][number]) => {
    const marque = d.marques.find((m) => m.id === s.m);
    return (
      <li key={s.n} class={marque?.estClient ? "cliente" : undefined}>
        <span class="numero">{s.n}</span>
        <span><LienExterne url={s.u}>{s.t || s.d || "Page sans titre"}</LienExterne><span class="discret">{s.d || "Domaine non communiqué par Google"}{marque ? (marque.estClient ? ", site de la marque" : `, ${marque.nom}`) : ""}</span></span>
      </li>
    );
  };
  return (
    <details class="bloc-reponse" open={ouvert}>
      <summary>
        <Traits petit traits={String((r.nomme ? 1 : 0) + (r.cite ? 2 : 0))} libelle={resumer(r)} />
        <span><strong>{r.origine === "api" ? `Réponse ${numero}` : `Relevée à la main le ${dateHeure(r.cree)}`}</strong> <span class="discret">{resumer(r)}</span></span>
      </summary>
      <div class="lecture">
        <div>
          {r.texte ? <TexteReponse texte={r.texte} {...reperees} sources={r.sources} /> : <p class="discret">Texte effacé à la fin de sa durée de conservation. Les mesures restent.</p>}
          {r.tronquee && <p class="discret">Réponse coupée à la longueur maximale.</p>}
          {retirer && <button type="button" class="lien" onClick={retirer}>Retirer cette réponse</button>}
        </div>
        <aside>
          <h3>{deMemoire ? "Adresses écrites de mémoire" : "Sources citées"}</h3>
          {citees.length > 0 ? <ol class="sources">{citees.map(ligne)}</ol>
            : <p class="discret">{r.recherche ? "Aucune" : `Aucune, la recherche web était coupée pour ${FICHES[r.moteur].nom}`}</p>}
          {deMemoire && <p class="discret">La recherche web était coupée pour {FICHES[r.moteur].nom} : ces adresses ne comptent pas comme citations.</p>}
          {consultees.length > 0 && <details><summary>{compter(consultees.length, "page lue sans être citée", "pages lues sans être citées")}</summary><ol class="sources">{consultees.map(ligne)}</ol></details>}
          {r.requetes.length > 0 && <><h3>Recherches lancées</h3><ul class="requetes">{r.requetes.map((q) => <li key={q}>{q}</li>)}</ul></>}
          {r.modele && <p class="discret">Modèle {r.modele}</p>}
        </aside>
      </div>
    </details>
  );
}

function Recopier({ id, question, moteur, onFermer, ajoute }: { id: string; question: string; moteur: MoteurId; onFermer: () => void; ajoute: () => void }) {
  const [choisi, setChoisi] = useState<MoteurId>(moteur);
  const [texte, setTexte] = useState("");
  const [adresses, setAdresses] = useState("");
  const annoncer = useAnnonce();
  const envoi = useAction(async () => {
    const lu = await envoyer<{ nomme: boolean; cite: boolean }>("POST", `/api/clients/${id}/questions/${question}/observations`, {
      moteur: choisi, texte, adresses: adresses.split(/\s+/).filter(Boolean),
    });
    annoncer(lu.nomme ? "Réponse enregistrée : la marque y est nommée" : "Réponse enregistrée : la marque n'y est pas nommée");
    ajoute();
    onFermer();
  });
  return (
    <Dialogue titre="Recopier une réponse de l'application" onFermer={onFermer}>
      <p class="aide">Posez la question dans une conversation neuve, puis collez la réponse. Elle reste à part des relevés et sert à mesurer l'écart avec l'API.</p>
      <Formulaire onEnvoi={() => void envoi.lancer()}>
        <Selection libelle="Application" valeur={choisi} onChange={setChoisi} options={MOTEURS.map((m): [MoteurId, string] => [m, FICHES[m].nom])} />
        <Champ libelle="Réponse" valeur={texte} onChange={setTexte} lignes={8} requis maxLength={30_000} />
        <Champ libelle="Adresses des sources affichées" valeur={adresses} onChange={setAdresses} lignes={3} aide="Facultatif, une par ligne." />
        {envoi.erreur && <Avis type="erreur">{envoi.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={envoi.enCours}>Enregistrer</Bouton><Bouton variante="lien" onClick={onFermer}>Annuler</Bouton></div>
      </Formulaire>
    </Dialogue>
  );
}

const RETOURS: Record<string, string> = {
  "": "Retour à l'aperçu", "/terrain": "Retour au terrain", "/trophees": "Retour aux trophées", "/missions": "Retour aux missions",
  "/questions": "Toutes les questions", "/verbatims": "Retour aux verbatims",
};

export function PageQuestion({ id, questionId }: { id: string; questionId: string }) {
  const { moi } = useSession();
  const agence = moi.role !== "client";
  const annoncer = useAnnonce();
  const [releve, setReleve] = useState<string | null>(null);
  // On arrive ici depuis un onglet filtré : la réponse ouverte est celle du moteur qu'on y lisait.
  const { filtres } = useFiltres(id);
  const [moteur, setMoteur] = usePasse<MoteurId | null>(`moteur:${questionId}`, filtres.moteur === "tous" ? null : filtres.moteur);
  const [origine] = useState(() => { const de = provenance(); return de?.startsWith(`/clients/${id}`) ? de : undefined; });
  const [fenetre, setFenetre] = useState<"recopier" | "supprimer" | null>(null);
  const ressource = useDonnees<DetailQuestion>(`/api/clients/${id}/questions/${questionId}${releve ? `?releve=${releve}` : ""}`, true);
  const suivre = useAction(async (active: boolean) => {
    await envoyer("PATCH", `/api/clients/${id}/questions/${questionId}`, { active });
    annoncer(active ? "La question sera posée au prochain relevé" : "La question ne sera plus posée, son historique reste");
    await ressource.recharger();
  });
  const supprimer = useAction(async () => { await envoyer("DELETE", `/api/clients/${id}/questions/${questionId}`); aller(`/clients/${id}/questions`); });
  const retirer = useAction(async (reponse: string) => { await envoyer("DELETE", `/api/clients/${id}/observations/${reponse}`); await ressource.recharger(); });
  // Sur téléphone, l'historique s'ouvre sur les relevés récents, à droite.
  const versLaFin = useCallback((element: HTMLDivElement | null) => { if (element) element.scrollLeft = element.scrollWidth; }, []);
  useTitre(ressource.donnees?.question.texte ?? "Question");
  const donnees = ressource.donnees;
  // Un nom que personne n'a déclaré se cherche avec ses majuscules, comme au moment du tri.
  const reperees = useMemo<Reperees>(() => ({
    marques: [...(donnees?.marques ?? []), ...(donnees?.geo ?? []).map(({ id: g, nom }) => ({ id: g, nom, variantes: [], domaines: [], estClient: false, casse: true }))],
    autres: new Set(donnees?.geo.map((g) => g.id)),
  }), [donnees]);
  return (
    <>
      <OngletsSite id={id} />
      <Retour vers={origine ?? `/clients/${id}/questions`}>{RETOURS[origine?.slice(`/clients/${id}`.length) ?? "/questions"] ?? "Retour"}</Retour>
      <Attendre ressource={ressource} lignes={8}>{(d) => {
        const presents = MOTEURS.filter((m) => d.historique.some((h) => h.cases[m]) || d.observations.some((o) => o.moteur === m));
        const courant = moteur && presents.includes(moteur) ? moteur : (presents[0] ?? "chatgpt");
        const colonnes = d.historique.slice(0, 8).reverse();
        const reponses = d.reponses.filter((r) => r.moteur === courant);
        const observations = d.observations.filter((r) => r.moteur === courant);
        return (
          <>
            <header class="entete">
              <div><h1 class="question">{typo(d.question.texte)}</h1>{!d.question.active && <p class="discret">Plus suivie. L'historique reste consultable.</p>}</div>
            </header>
            {presents.length === 0 ? <div class="vide"><p>Aucune réponse pour l'instant. Elles arriveront au prochain relevé.</p></div> : (
              <>
                <section class="bloc">
                  <h2 class="invisible">Relevé par relevé</h2>
                  <div class="defile" ref={versLaFin} tabIndex={0} role="region" aria-label="Historique de la question"><table class="historique">
                    <thead><tr><th><span class="invisible">Moteur</span></th>{colonnes.map((h) => (
                      <th key={h.releveId}><button type="button" aria-pressed={h.releveId === d.releveId} onClick={() => setReleve(h.releveId)}>{dateCourte(h.date)}</button></th>
                    ))}</tr></thead>
                    <tbody>{presents.map((m) => (
                      <tr key={m}><th scope="row">{FICHES[m].nom}</th>{colonnes.map((h) => (
                        <td key={h.releveId} class={h.releveId === d.releveId ? "choisi" : undefined}>{h.cases[m] ? <Traits traits={h.cases[m].traits} libelle={phraseCase(FICHES[m].nom, h.cases[m])} /> : <span class="discret">n. d.</span>}</td>
                      ))}</tr>
                    ))}</tbody>
                  </table></div>
                  <Legende />
                </section>
                <section class="bloc">
                  <div class="choix" role="group" aria-label="Moteur">{presents.map((m) => (
                    <button type="button" key={m} aria-pressed={m === courant} onClick={() => setMoteur(m)}>Selon {FICHES[m].nom}</button>
                  ))}</div>
                  {d.geo.length > 0 && <p class="discret note"><span class="concurrent">Souligné</span> : marque suivie. <span class="concurrent geo">En pointillé</span> : concurrent GEO.</p>}
                  {reponses.map((r, i) => <BlocReponse key={r.id} r={r} numero={i + 1} d={d} reperees={reperees} ouvert={i === 0} />)}
                  {reponses.length === 0 && <p class="discret">Pas de réponse de {FICHES[courant].nom} à ce relevé</p>}
                  {observations.length > 0 && <><h2 class="espace">Vu dans l'application</h2>{observations.map((r, i) => <BlocReponse key={r.id} r={r} numero={i + 1} d={d} reperees={reperees} ouvert={false} {...(agence && { retirer: () => void retirer.lancer(r.id) })} />)}</>}
                  {retirer.erreur && <Avis type="erreur">{retirer.erreur}</Avis>}
                </section>
              </>
            )}
            {agence && (
              <div class="actions separe">
                <Bouton onClick={() => setFenetre("recopier")}>Recopier une réponse de l'application</Bouton>
                <Bouton variante="lien" enCours={suivre.enCours} onClick={() => void suivre.lancer(!d.question.active)}>{d.question.active ? "Ne plus poser" : "Poser à nouveau"}</Bouton>
                <Bouton variante="lien" onClick={() => setFenetre("supprimer")}>Supprimer</Bouton>
              </div>
            )}
            {suivre.erreur && <Avis type="erreur">{suivre.erreur}</Avis>}
            {fenetre === "recopier" && <Recopier id={id} question={questionId} moteur={courant} onFermer={() => setFenetre(null)} ajoute={() => void ressource.recharger()} />}
            {fenetre === "supprimer" && (
              <Confirmer titre="Supprimer la question" action="Supprimer" onOui={() => void supprimer.lancer()} onFermer={() => setFenetre(null)} enCours={supprimer.enCours} erreur={supprimer.erreur}>
                <p>La question et toutes ses réponses disparaissent, y compris des moyennes passées. Pour garder l'historique, choisissez plutôt "Ne plus poser".</p>
              </Confirmer>
            )}
          </>
        );
      }}</Attendre>
    </>
  );
}
