// Le plan d'actions : par où commencer, d'après les dernières mesures. Il ne remplace pas les missions : une action réunit
// des pistes et dit pourquoi elles comptent, une mission vise une seule cible et se mesure avant et après.

import { useState } from "preact/hooks";
import { AXES, type Axe, type LignePlan, type StatutAction, type VuePlan } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, BoutonCopier, Case, Champ, Dialogue, Formulaire, Selection, useAnnonce, useTitre } from "../composants/base.tsx";
import { EnteteSite } from "../composants/cadre.tsx";
import { retenir, useRetenu, useSite } from "../filtres.tsx";
import { compter, dateCourte } from "../format.ts";
import { constater, EQUIPES, estRevenue, intitulerAction, listerEtapes, NOMS_AXES, NOMS_IMPACTS, NOMS_STATUTS, rediger, statuer, trouverSource } from "../plan.ts";
import { aller, Lien } from "../routeur.tsx";

/** Une date de calendrier, telle que le champ l'écrit et telle que le serveur la garde : midi, heure de l'appareil. */
const versChamp = (t: number | null): string => {
  if (t === null) return "";
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const versDate = (champ: string): number | null => (champ ? new Date(`${champ}T12:00:00`).getTime() : null);
const enRetard = (l: LignePlan): boolean => l.suivi?.echeance != null && ["a_faire", "en_cours"].includes(statuer(l)) && versChamp(l.suivi.echeance) < versChamp(Date.now());

/** Où en est l'action, au bout de sa ligne. */
function dire(l: LignePlan, v: VuePlan): string {
  const s = l.suivi;
  const faites = s ? s.etapes.length : 0;
  if (s && statuer(l) === "faite") {
    const suite = v.releve !== null && v.releve > s.le ? "rien de nouveau observé depuis" : v.prochain ? `le relevé du ${dateCourte(v.prochain)} dira ce qui a changé` : "le prochain relevé dira ce qui a changé";
    return `Notée faite${s.par ? ` par ${s.par}` : ""} le ${dateCourte(s.le)}, ${suite}`;
  }
  return [
    NOMS_AXES[l.axe],
    s?.responsable?.nom.split(" ")[0] ?? "",
    s?.echeance ? `pour le ${dateCourte(s.echeance)}` : "",
    faites > 0 ? `${faites} étape${faites > 1 ? "s" : ""} sur ${listerEtapes(l.cle).length}` : "",
    l.missions > 0 ? compter(l.missions, "mission ouverte", "missions ouvertes") : "",
  ].filter(Boolean).join(", ");
}

function Liste({ titre, lignes, v, ouvrir }: { titre: string; lignes: LignePlan[]; v: VuePlan; ouvrir: (cle: string) => void }) {
  if (lignes.length === 0) return null;
  return (
    <section class="bloc">
      <h2>{titre}</h2>
      <ul class="pistes plan">{lignes.map((l) => (
        <li key={l.cle}>
          <button type="button" onClick={() => ouvrir(l.cle)}>
            <span class="intitule">{intitulerAction(l.cle)}</span>
            <span class="enjeu">{NOMS_IMPACTS[l.impact]}</span>
            <span class="raison">{constater(l)}</span>
            <span class="etat">{dire(l, v)}{enRetard(l) && <strong class="alerte">En retard</strong>}{estRevenue(l) && <strong class="alerte">Toujours observée depuis le {dateCourte(l.suivi!.le)}</strong>}</span>
          </button>
        </li>
      ))}</ul>
    </section>
  );
}

function Detail({ l, v, fermer, recharger }: { l: LignePlan; v: VuePlan; fermer: () => void; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  const revenue = estRevenue(l);
  const [statut, setStatut] = useState<StatutAction>(statuer(l));
  const [responsable, setResponsable] = useState(l.suivi?.responsable?.id ?? "");
  const [echeance, setEcheance] = useState(versChamp(l.suivi?.echeance ?? null));
  // Revenue, l'action se reprend du début.
  const [etapes, setEtapes] = useState<number[]>(revenue ? [] : (l.suivi?.etapes ?? []));
  const [note, setNote] = useState(l.suivi?.note ?? "");
  const noms = listerEtapes(l.cle);
  const source = trouverSource(l.cle);
  const base = `/api/clients/${v.client.id}/plan`;
  const finir = async (message: string): Promise<void> => { await recharger(); fermer(); annoncer(message); };
  const enregistrer = useAction(async () => {
    await envoyer("PATCH", base, { cle: l.cle, statut, responsable: responsable || null, echeance: versDate(echeance), etapes, note: note || null });
    await finir(statut === "faite" ? "Action faite. Elle apparaîtra sur la courbe de visibilité" : statut === "ecartee" ? "Action écartée" : "Action enregistrée");
  });
  const annuler = useAction(async () => { await envoyer("POST", `${base}/annuler`, { cle: l.cle }); await finir("Action remise à faire"); });
  const close = !revenue && (l.suivi?.statut === "faite" || l.suivi?.statut === "ecartee");
  const cocher = (rang: number, oui: boolean): void => {
    setEtapes((avant) => (oui ? [...avant, rang] : avant.filter((r) => r !== rang)));
    if (oui && statut === "a_faire") setStatut("en_cours");
  };
  // Une personne partie de l'équipe garde son nom sur l'action, sans pouvoir en reprendre une.
  const equipe: Array<[string, string]> = [["", "Personne"], ...v.equipe.map((p): [string, string] => [p.id, p.nom]), ...(l.suivi?.responsable && !v.equipe.some((p) => p.id === l.suivi!.responsable!.id) ? [[l.suivi.responsable.id, l.suivi.responsable.nom] as [string, string]] : [])];
  return (
    <Dialogue titre={intitulerAction(l.cle)} onFermer={fermer}>
      <p>{constater(l)}</p>
      <dl class="reperes-action">
        <div><dt>Impact</dt><dd>{{ fort: "Fort", moyen: "Moyen", faible: "Faible" }[l.impact]}</dd></div>
        <div><dt>Sujet</dt><dd>{NOMS_AXES[l.axe]}</dd></div>
        <div><dt>Équipe</dt><dd>{EQUIPES[l.axe]}</dd></div>
        <div><dt>Mesuré dans</dt><dd><Lien class="lien" vers={`/clients/${v.client.id}/${source.page}`} onClick={fermer}>{source.nom}</Lien></dd></div>
      </dl>
      {l.genre && l.pistes + l.missions > 0 && (
        <p class="discret">{l.pistes > 0 && <button type="button" class="lien" onClick={() => { retenir(`genre-piste:${v.client.id}`, l.genre); fermer(); aller(`/clients/${v.client.id}/missions`); }}>{l.pistes < 2 ? "Voir la piste dans Missions" : `Voir les ${l.pistes} pistes dans Missions`}</button>}{l.missions > 0 && `${l.pistes > 0 ? ", " : ""}${compter(l.missions, "mission déjà ouverte", "missions déjà ouvertes")}`}</p>
      )}
      <Formulaire onEnvoi={() => void enregistrer.lancer()}>
        <div class="etapes" role="group" aria-label="Étapes">
          <h3>Étapes{etapes.length > 0 && <span class="discret">{etapes.length} sur {noms.length}</span>}</h3>
          {noms.map((nom, i) => <Case key={nom} libelle={nom} cochee={etapes.includes(i)} onChange={(oui) => cocher(i, oui)} />)}
        </div>
        <div class="grille-champs trois">
          <Selection libelle="Statut" valeur={statut} onChange={setStatut} options={(["a_faire", "en_cours", "faite", "ecartee"] as const).map((s) => [s, NOMS_STATUTS[s]] as const)} />
          <Selection libelle="Responsable" valeur={responsable} onChange={setResponsable} options={equipe} />
          <Champ libelle="Échéance" type="date" valeur={echeance} onChange={setEcheance} />
        </div>
        <Champ libelle="Note" valeur={note} onChange={setNote} lignes={2} maxLength={500} />
        {(enregistrer.erreur ?? annuler.erreur) && <Avis type="erreur">{enregistrer.erreur ?? annuler.erreur}</Avis>}
        <div class="actions">
          <Bouton type="submit" variante="principal" enCours={enregistrer.enCours}>Enregistrer</Bouton>
          <BoutonCopier texte={rediger(v, l, note)}>Copier comme prompt</BoutonCopier>
          {close && <Bouton variante="lien" enCours={annuler.enCours} onClick={() => void annuler.lancer()}>Remettre à faire</Bouton>}
        </div>
      </Formulaire>
    </Dialogue>
  );
}

export function PagePlan({ id }: { id: string }) {
  const site = useSite(id);
  const ressource = useDonnees<VuePlan>(`/api/clients/${id}/plan`, true);
  const [axe, setAxe] = useRetenu<Axe | "tous">(`axe-plan:${id}`, "tous");
  const [cle, setCle] = useState<string | null>(null);
  useTitre(`Plan d'actions, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Plan d'actions" />
      <p class="chapeau">Ce qui freine la marque dans les réponses, d'après les derniers relevés. Une action dit par où commencer, les missions en mesurent l'effet cible par cible.</p>
      <Attendre ressource={ressource} lignes={8}>{(v) => {
        const presents = AXES.filter((a) => v.lignes.some((l) => l.axe === a));
        const voulu = axe !== "tous" && !presents.includes(axe) ? "tous" : axe;
        const lignes = v.lignes.filter((l) => voulu === "tous" || l.axe === voulu);
        const de = (s: StatutAction): LignePlan[] => lignes.filter((l) => statuer(l) === s);
        const choisie = v.lignes.find((l) => l.cle === cle);
        const ecartees = de("ecartee");
        return (
          <>
            {v.releve === null && <Avis>Le premier relevé n'est pas terminé : seul l'accès au site peut être jugé pour l'instant.</Avis>}
            {presents.length > 1 && (
              <div class="choix" role="group" aria-label="Sujet">
                {(["tous", ...presents] as const).map((a) => <button key={a} type="button" aria-pressed={voulu === a} onClick={() => setAxe(a)}>{a === "tous" ? "Tous les sujets" : NOMS_AXES[a]}</button>)}
              </div>
            )}
            {v.lignes.length === 0 && <div class="vide"><p>Aucun frein mesuré pour l'instant</p></div>}
            <Liste titre="En cours" lignes={de("en_cours")} v={v} ouvrir={setCle} />
            <Liste titre="À faire" lignes={de("a_faire")} v={v} ouvrir={setCle} />
            <Liste titre="Faites" lignes={de("faite")} v={v} ouvrir={setCle} />
            {voulu === "tous" && v.reglees.length > 0 && (
              <section class="bloc">
                <h2>Réglées</h2>
                <p class="aide">Faites, et plus rien ne les signale dans les mesures</p>
                <ul class="lignes">{v.reglees.map((r) => <li key={r.cle}><span>{intitulerAction(r.cle)}</span><span class="discret">{r.par ? `${r.par}, ` : ""}le {dateCourte(r.le)}</span></li>)}</ul>
              </section>
            )}
            {ecartees.length > 0 && (
              <details class="ecartes bloc">
                <summary>{compter(ecartees.length, "action écartée", "actions écartées")}</summary>
                <ul class="lignes">{ecartees.map((l) => <li key={l.cle}><span>{intitulerAction(l.cle)}</span><button type="button" class="lien" onClick={() => setCle(l.cle)}>Ouvrir</button></li>)}</ul>
              </details>
            )}
            {choisie && <Detail key={choisie.cle} l={choisie} v={v} fermer={() => setCle(null)} recharger={ressource.recharger} />}
          </>
        );
      }}</Attendre>
    </>
  );
}
