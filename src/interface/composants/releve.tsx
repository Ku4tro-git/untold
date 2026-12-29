// Lancer un relevé et suivre son avancement.

import { useEffect, useRef } from "preact/hooks";
import { FICHES } from "../../commun/moteurs.ts";
import type { Avancement, FicheClient } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees, type Ressource } from "../api.ts";
import { argent, compter, dateHeure, enumerer } from "../format.ts";
import { erreurMoteur, MOTIFS } from "../textes.ts";
import { Attendre, Avis, Bouton, Dialogue } from "./base.tsx";
import { avecLogos, NomMoteur } from "./moteur.tsx";
import { Traits } from "./traits.tsx";

export function useAvancement(id: string, finir: () => void): Ressource<Avancement> {
  const ressource = useDonnees<Avancement>(`/api/clients/${id}/avancement`);
  const enCours = ressource.donnees?.releve?.statut === "encours";
  const etait = useRef(false);
  useEffect(() => {
    if (etait.current && !enCours) finir();
    etait.current = enCours;
    if (!enCours) return;
    const minuterie = setInterval(() => { if (!document.hidden) void ressource.recharger(); }, __DEMO__ ? 900 : 5000);
    return () => clearInterval(minuterie);
  }, [enCours, ressource.recharger]);
  return ressource;
}

/** Par paquets de cinq, comme on compte des bâtons. */
const decouperTraits = (traits: string): string[] => traits.match(/.{1,5}/g) ?? [];

export function Progression({ a, id, affiche, recharger, agence }: { a: Avancement; id: string; affiche: string | undefined; recharger: () => void; agence: boolean }) {
  const arreter = useAction(async () => { await envoyer("DELETE", `/api/clients/${id}/releves/${a.releve!.id}`); recharger(); });
  const { releve, faites } = a;
  if (!releve) return null;
  const motif = releve.statut === "interrompu" && MOTIFS[releve.motif ?? ""];
  if (releve.statut !== "encours" && !motif && a.erreurs.length === 0) return null;
  const ecarte = releve.statut !== "encours" && releve.prevues > 0 && faites < 0.5 * releve.prevues && affiche && affiche !== releve.id;
  return (
    <section class="progression" aria-live="polite">
      {releve.statut === "encours" ? (
        <>
          <div class="sous-entete"><h2>Relevé en cours</h2>{agence && <Bouton variante="lien" enCours={arreter.enCours} onClick={() => void arreter.lancer()}>Arrêter</Bouton>}</div>
          <p>{compter(faites, "réponse reçue", "réponses reçues")} sur {releve.prevues}. Quelques questions partent chaque minute, vous pouvez fermer la page.</p>
          <ul class="direct">{a.moteurs.map((m) => (
            <li key={m.moteur}><span><NomMoteur moteur={m.moteur} /></span><span class="file">{decouperTraits(m.traits).map((t, i) => <Traits key={i} petit traits={t} libelle={`${t.length} réponses`} />)}</span><span class="discret">{m.traits.length} sur {m.prevues}</span></li>
          ))}</ul>
        </>
      ) : motif && (releve.prevues === 0 ? <p>Le relevé prévu le {dateHeure(releve.cree)} n'est pas parti : {motif}.</p>
        : <p>Le relevé du {dateHeure(releve.cree)} s'est interrompu : {motif}. {compter(faites, "réponse reçue", "réponses reçues")} sur {releve.prevues}.</p>)}
      {a.erreurs.length > 0 && <Avis type="attention"><ul>{a.erreurs.map((e) => <li key={e.moteur + e.code}>{erreurMoteur(e.moteur, e.code)} {compter(e.n, "question concernée", "questions concernées")}.{e.detail && <span class="discret"> {e.detail}</span>}</li>)}</ul></Avis>}
      {ecarte && <p class="discret">Moins de la moitié des réponses sont arrivées : le tableau montre encore le relevé précédent.</p>}
      {arreter.erreur && <Avis type="erreur">{arreter.erreur}</Avis>}
    </section>
  );
}

export function LancerReleve({ id, onFermer, lance }: { id: string; onFermer: () => void; lance: () => void }) {
  const fiche = useDonnees<FicheClient>(`/api/clients/${id}`);
  const lancer = useAction(async () => { await envoyer("POST", `/api/clients/${id}/releves`); lance(); onFermer(); });
  return (
    <Dialogue titre="Lancer un relevé" onFermer={onFermer}>
      <Attendre ressource={fiche} lignes={2}>{(f) => {
        const actives = f.questions.filter((q) => q.active).length;
        const cout = f.moteurs.reduce((t, m) => t + f.couts!.parReponse[m], 0) * actives * f.repetitions;
        return <p>{compter(actives, "question")}, {f.repetitions === 1 ? "une fois" : `${f.repetitions} fois`} chacune, chez {avecLogos(enumerer(f.moteurs.map((m) => FICHES[m].nom)))} : {compter(actives * f.repetitions * f.moteurs.length, "réponse")} à demander, pour environ {argent(cout)}.</p>;
      }}</Attendre>
      {lancer.erreur && <Avis type="erreur">{lancer.erreur}</Avis>}
      <div class="actions"><Bouton variante="principal" enCours={lancer.enCours} disabled={!fiche.donnees} onClick={() => void lancer.lancer()}>Lancer</Bouton><Bouton variante="lien" onClick={onFermer}>Annuler</Bouton></div>
    </Dialogue>
  );
}
