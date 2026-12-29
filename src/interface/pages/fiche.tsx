import { useMemo, useState } from "preact/hooks";
import { relevesParMois, type Frequence } from "../../commun/calendrier.ts";
import { MOTEURS, type MoteurId } from "../../commun/moteurs.ts";
import type { FicheClient, MarqueSuivie, Partage } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, BoutonCopier, Case, Champ, Confirmer, Dialogue, Formulaire, Selection, useAnnonce, useTitre } from "../composants/base.tsx";
import { aller, EnteteSite, parProjet, useSession } from "../composants/cadre.tsx";
import { argent, compter, dateCourte, dateHeure, typo } from "../format.ts";
import { nommerSite } from "../filtres.tsx";
import { Lien, lienComplet } from "../routeur.tsx";
import { NomMoteur } from "../composants/moteur.tsx";
import { enLignes } from "./clients.tsx";

type PropsSection = { f: FicheClient; recharger: () => Promise<void> };

const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

function Rythme({ f, recharger }: PropsSection) {
  const annoncer = useAnnonce();
  const admin = useSession().moi.role === "admin";
  const [s, setS] = useState({
    statut: f.statut, frequence: f.frequence, jour: f.jour, heure: String(f.heure), repetitions: String(f.repetitions),
    moteurs: f.moteurs, plafond: f.plafond === null ? "" : String(f.plafond), ville: f.ville ?? "", region: f.region ?? "", pays: f.pays,
  });
  const changer = (n: Partial<typeof s>): void => setS((a) => ({ ...a, ...n }));
  const questions = f.questions.filter((q) => q.active).length;
  const parReleve = questions * (Number(s.repetitions) || 0) * s.moteurs.reduce((t, m) => t + f.couts!.parReponse[m], 0);
  const mensuel = s.statut === "pause" ? 0 : parReleve * relevesParMois(s.frequence);
  const enregistrer = useAction(async () => {
    await envoyer("PATCH", `/api/clients/${f.id}`, {
      statut: s.statut, frequence: s.frequence, jour: s.frequence === "hebdomadaire" ? Math.min(s.jour, 7) : s.jour, heure: Number(s.heure),
      repetitions: Number(s.repetitions), moteurs: s.moteurs, ...(admin && { plafond: s.plafond === "" ? null : Number(s.plafond.replace(",", ".")) }),
      ville: s.ville || null, region: s.region || null, pays: s.pays,
    });
    annoncer("Rythme enregistré");
    await recharger();
  });
  return (
    <section class="bloc">
      <h2>Rythme et budget</h2>
      <Formulaire onEnvoi={() => void enregistrer.lancer()}>
        <div class="grille-champs trois">
          <Selection libelle="Relevés" valeur={s.frequence} onChange={(v: Frequence) => changer({ frequence: v, jour: v === "hebdomadaire" ? 1 : Math.min(s.jour, 28) })}
            options={[["quotidien", "Chaque jour"], ["hebdomadaire", "Chaque semaine"], ["mensuel", "Chaque mois"], ["manuel", "À la demande"]]} />
          {s.frequence === "hebdomadaire" && <Selection libelle="Jour" valeur={String(Math.min(s.jour, 7))} onChange={(v) => changer({ jour: Number(v) })} options={JOURS.map((j, i): [string, string] => [String(i + 1), j])} />}
          {s.frequence === "mensuel" && <Selection libelle="Jour du mois" valeur={String(s.jour)} onChange={(v) => changer({ jour: Number(v) })} options={Array.from({ length: 28 }, (_, i): [string, string] => [String(i + 1), String(i + 1)])} />}
          {s.frequence !== "manuel" && <Selection libelle="Heure" valeur={s.heure} onChange={(v) => changer({ heure: v })} options={Array.from({ length: 24 }, (_, i): [string, string] => [String(i), `${String(i).padStart(2, "0")}:00`])} />}
        </div>
        <div class="grille-champs trois">
          <Selection libelle="Fois par question" valeur={s.repetitions} onChange={(v) => changer({ repetitions: v })} options={Array.from({ length: 10 }, (_, i): [string, string] => [String(i + 1), String(i + 1)])}
            aide="Chaque fois de plus coûte autant que la première. Une seule suffit pour suivre l'ensemble. À partir de trois, un changement se lit question par question." />
          <Champ libelle="Plafond pour ce site" type="number" min={0} pas={1} suffixe="$ par mois" valeur={s.plafond} onChange={(v) => changer({ plafond: v })} inactif={!admin} aide={admin ? "Vide : seul le plafond général s'applique." : "Fixé par un administrateur."} />
        </div>
        <fieldset><legend>Moteurs interrogés</legend>{MOTEURS.map((m) => (
          <Case key={m} libelle={<NomMoteur moteur={m} />} cochee={s.moteurs.includes(m)} onChange={(v) => changer({ moteurs: v ? MOTEURS.filter((x) => x === m || s.moteurs.includes(x)) : s.moteurs.filter((x: MoteurId) => x !== m) })} />
        ))}</fieldset>
        <div class="grille-champs trois">
          <Champ libelle="Ville" valeur={s.ville} onChange={(v) => changer({ ville: v })} />
          <Champ libelle="Région" valeur={s.region} onChange={(v) => changer({ region: v })} />
          <Champ libelle="Pays" valeur={s.pays} onChange={(v) => changer({ pays: v.toUpperCase() })} maxLength={2} aide="Code à deux lettres" />
        </div>
        <Case libelle="Suspendre les relevés programmés" cochee={s.statut === "pause"} onChange={(v) => changer({ statut: v ? "pause" : "actif" })} />
        <p class="estimation"><strong>{argent(mensuel)} par mois environ</strong><span class="discret">{compter(questions * (Number(s.repetitions) || 0) * s.moteurs.length, "réponse")} par relevé, soit {argent(parReleve)}. Déjà dépensé en {new Intl.DateTimeFormat("fr-FR", { month: "long" }).format(new Date())} : {argent(f.couts!.ceMois)}.</span></p>
        {enregistrer.erreur && <Avis type="erreur">{enregistrer.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={enregistrer.enCours} disabled={s.moteurs.length === 0}>Enregistrer le rythme</Bouton></div>
      </Formulaire>
    </section>
  );
}

function EditerMarque({ f, marque, onFermer, recharger }: PropsSection & { marque: MarqueSuivie | null; onFermer: () => void }) {
  const annoncer = useAnnonce();
  const [nom, setNom] = useState(marque?.nom ?? "");
  const [variantes, setVariantes] = useState(marque?.variantes.join("\n") ?? "");
  const [domaines, setDomaines] = useState(marque?.domaines.join("\n") ?? "");
  const [casse, setCasse] = useState(marque?.casse ?? false);
  const envoi = useAction(async () => {
    const corps = { nom, variantes: enLignes(variantes), domaines: enLignes(domaines), casse };
    await (marque ? envoyer("PATCH", `/api/clients/${f.id}/marques/${marque.id}`, corps) : envoyer("POST", `/api/clients/${f.id}/marques`, corps));
    annoncer("Enregistré. L'historique se recalcule sans nouvel appel payant.");
    onFermer();
    await recharger();
  });
  return (
    <Dialogue titre={marque ? marque.nom : "Ajouter un concurrent"} onFermer={onFermer}>
      <Formulaire onEnvoi={() => void envoi.lancer()}>
        <Champ libelle="Nom" valeur={nom} onChange={setNom} requis maxLength={80} />
        <Champ libelle="Autres écritures" valeur={variantes} onChange={setVariantes} lignes={3} aide="Une par ligne : sigle, ancien nom, nom court. Accents, majuscules et tirets sont déjà pris en compte." />
        <Champ libelle="Sites" valeur={domaines} onChange={setDomaines} lignes={2} aide="Un domaine par ligne, sans page à la suite. Les sous-domaines sont compris." />
        <Case libelle="Exiger les majuscules" cochee={casse} onChange={setCasse} aide="À cocher si le nom est aussi un mot courant, comme Orange ou Carrefour." />
        {envoi.erreur && <Avis type="erreur">{envoi.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={envoi.enCours}>Enregistrer</Bouton><Bouton variante="lien" onClick={onFermer}>Annuler</Bouton></div>
      </Formulaire>
    </Dialogue>
  );
}

function Marques({ f, recharger }: PropsSection) {
  const [ouverte, setOuverte] = useState<MarqueSuivie | "nouvelle" | null>(null);
  const retirer = useAction(async (id: string) => { await envoyer("DELETE", `/api/clients/${f.id}/marques/${id}`); await recharger(); });
  const cliente = f.marques.find((m) => m.estClient)!;
  const decrire = (m: MarqueSuivie): string => [m.variantes.length > 0 ? `aussi ${m.variantes.join(", ")}` : "", m.domaines.join(", ")].filter(Boolean).join(". ") || "Aucun site enregistré";
  return (
    <section class="bloc">
      <h2>Marques suivies</h2>
      <p class="aide">Vingt au maximum. Le filtre "Concurrents GEO" de l'onglet Concurrents montre les autres marques que les moteurs nomment, à suivre d'un clic.</p>
      {f.relecture && <Avis>L'historique est en cours de relecture avec les nouveaux noms. Les chiffres se stabilisent dans quelques minutes.</Avis>}
      <ul class="lignes">
        <li><span><strong>{cliente.nom}</strong><span class="discret">Le client. {decrire(cliente)}</span></span><Bouton variante="lien" onClick={() => setOuverte(cliente)}>Modifier</Bouton></li>
        {f.marques.filter((m) => !m.estClient).map((m) => (
          <li key={m.id}><span><strong>{m.nom}</strong><span class="discret">{decrire(m)}</span></span>
            <span class="actions"><Bouton variante="lien" onClick={() => setOuverte(m)}>Modifier</Bouton><Bouton variante="lien" nom={`Retirer ${m.nom}`} disabled={retirer.enCours} onClick={() => void retirer.lancer(m.id)}>Retirer</Bouton></span></li>
        ))}
      </ul>
      {retirer.erreur && <Avis type="erreur">{retirer.erreur}</Avis>}
      <div class="actions"><Bouton onClick={() => setOuverte("nouvelle")}>Ajouter un concurrent</Bouton></div>
      {ouverte && <EditerMarque f={f} marque={ouverte === "nouvelle" ? null : ouverte} recharger={recharger} onFermer={() => setOuverte(null)} />}
    </section>
  );
}

function Questions({ f, recharger }: PropsSection) {
  const annoncer = useAnnonce();
  const [textes, setTextes] = useState("");
  const lues = useMemo(() => enLignes(textes), [textes]);
  const ajouter = useAction(async () => {
    const { ajoutees } = await envoyer<{ ajoutees: number }>("POST", `/api/clients/${f.id}/questions`, { textes: lues });
    annoncer(ajoutees === 0 ? "Ces questions existaient déjà" : `${compter(ajoutees, "question ajoutée", "questions ajoutées")}, au prochain relevé`);
    setTextes("");
    await recharger();
  });
  const basculer = useAction(async (id: string, active: boolean) => { await envoyer("PATCH", `/api/clients/${f.id}/questions/${id}`, { active }); await recharger(); });
  return (
    <section class="bloc">
      <h2>Questions <span class="discret">{f.questions.filter((q) => q.active).length} sur {f.questions.length} posées à chaque relevé</span></h2>
      {[...new Set(f.questions.map((q) => q.theme))].map((theme) => (
        <div class="groupe" key={theme ?? ""}>
          {(theme !== null || f.questions.some((q) => q.theme !== null)) && <h3>{theme ?? "En cours de classement"}</h3>}
          {f.questions.filter((q) => q.theme === theme).map((q) => <Case key={q.id} libelle={typo(q.texte)} cochee={q.active} onChange={(v) => void basculer.lancer(q.id, v)} />)}
        </div>
      ))}
      {basculer.erreur && <Avis type="erreur">{basculer.erreur}</Avis>}
      <Formulaire class="ajout" onEnvoi={() => void ajouter.lancer()}>
        <h3>Ajouter des questions</h3>
        <Champ libelle="Une question par ligne" valeur={textes} onChange={setTextes} lignes={4} requis />
        {ajouter.erreur && <Avis type="erreur">{ajouter.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" enCours={ajouter.enCours} disabled={lues.length === 0}>Ajouter {lues.length > 0 ? compter(lues.length, "question") : ""}</Bouton></div>
      </Formulaire>
      <p class="aide">Untold range chaque question dans une catégorie dans les minutes qui suivent son ajout, sans rien vous demander.</p>
      <p class="aide">Une question ne se corrige pas, sa mesure ne vaut que pour ses mots exacts. Décochez-la, puis ajoutez la nouvelle version.</p>
    </section>
  );
}

/** Créer un lien vers le rapport, et couper ceux qui circulent. Dans la fiche, et dans une fenêtre ouverte depuis l'aperçu. */
export function Partages({ id }: { id: string }) {
  const partages = useDonnees<Partage[]>(`/api/clients/${id}/partages`);
  const [jours, setJours] = useState<"7" | "30" | "90">("30");
  const [lien, setLien] = useState<string | null>(null);
  const creer = useAction(async () => {
    const { jeton } = await envoyer<{ jeton: string }>("POST", `/api/clients/${id}/partages`, { jours: Number(jours) });
    setLien(lienComplet(`/rapport/${jeton}`));
    await partages.recharger();
  });
  const revoquer = useAction(async (partage: string) => { await envoyer("DELETE", `/api/clients/${id}/partages/${partage}`); setLien(null); await partages.recharger(); });
  return (
    <>
      <p class="aide">Toute personne qui a le lien ouvre le rapport de ce site, sans compte et en lecture seule. Elle ne voit ni les coûts ni vos autres clients.</p>
      <div class="rangee"><Selection libelle="Durée du lien" valeur={jours} onChange={setJours} options={[["7", "7 jours"], ["30", "30 jours"], ["90", "90 jours"]]} largeur="moyen" /><Bouton enCours={creer.enCours} onClick={() => void creer.lancer()}>Créer un lien</Bouton></div>
      {creer.erreur && <Avis type="erreur">{creer.erreur}</Avis>}
      {lien && <div class="secret"><p>Copiez ce lien maintenant, il ne sera plus affiché.</p><code>{lien}</code><BoutonCopier texte={lien}>Copier le lien</BoutonCopier></div>}
      {partages.donnees && partages.donnees.length > 0 && (
        <ul class="lignes">{partages.donnees.map((p) => (
          <li key={p.id}><span>Expire le {dateCourte(p.expire)}<span class="discret">Créé par {p.par} le {dateCourte(p.cree)}, {p.vue ? `ouvert pour la dernière fois le ${dateHeure(p.vue)}` : "jamais ouvert"}</span></span><Bouton variante="lien" disabled={revoquer.enCours} onClick={() => void revoquer.lancer(p.id)}>Révoquer</Bouton></li>
        ))}</ul>
      )}
      {(revoquer.erreur ?? partages.erreur) && <Avis type="erreur">{revoquer.erreur ?? partages.erreur!.message}</Avis>}
    </>
  );
}

/** Ce que montre l'espace d'un compte client. */
function CoteClient({ f, recharger }: PropsSection) {
  const annoncer = useAnnonce();
  const montrer = useAction(async (jeuClient: boolean) => {
    await envoyer("PATCH", `/api/clients/${f.id}`, { jeuClient });
    await recharger();
    annoncer(jeuClient ? "Les comptes client voient le terrain" : "Les comptes client ne voient plus le terrain");
  });
  return (
    <section class="bloc">
      <h2>Espace client</h2>
      <Case libelle="Montrer le terrain et les trophées" cochee={f.jeuClient} onChange={(v) => void montrer.lancer(v)} aide="Les missions, les coûts et la fiche restent entre vous dans tous les cas." />
      {montrer.erreur && <Avis type="erreur">{montrer.erreur}</Avis>}
    </section>
  );
}

/** Le projet qui réunit ce site à d'autres : son nom, ses sites, et le moyen d'en changer. */
function Rattachement({ f, recharger }: PropsSection) {
  const annoncer = useAnnonce();
  const tous = useSession().clients.donnees ?? [];
  const projets = parProjet(tous);
  const freres = tous.filter((c) => c.projet.id === f.projet.id);
  const [nom, setNom] = useState(f.projet.nom);
  const [vers, setVers] = useState(f.projet.id);
  const renommer = useAction(async () => { await envoyer("PATCH", `/api/projets/${f.projet.id}`, { nom }); annoncer("Projet renommé"); await recharger(); });
  const deplacer = useAction(async () => {
    await envoyer("PATCH", `/api/clients/${f.id}`, { projetId: vers || null });
    annoncer(vers ? `Ce site fait maintenant partie de ${projets.find((p) => p.id === vers)?.nom}` : "Ce site a maintenant son propre projet");
    await recharger();
  });
  const seul = freres.length < 2;
  return (
    <section class="bloc">
      <h2>Projet</h2>
      <p class="aide">{seul ? "Ce projet n'a qu'un site. Ajoutez-en un autre pour les suivre côte à côte, chacun avec ses questions et ses concurrents." : `Ce projet réunit ${freres.map((c) => nommerSite(c, tous)).join(", ")}. Un accès client ouvre tous ses sites.`}</p>
      <div class="actions"><Lien class="bouton" vers={`/nouveau/${f.projet.id}`}>Ajouter un site à ce projet</Lien></div>
      {!seul && (
        <Formulaire class="ajout" onEnvoi={() => void renommer.lancer()}>
          <div class="rangee"><Champ libelle="Nom du projet" valeur={nom} onChange={setNom} requis maxLength={80} /><Bouton type="submit" enCours={renommer.enCours} disabled={nom.trim() === f.projet.nom}>Renommer</Bouton></div>
          {renommer.erreur && <Avis type="erreur">{renommer.erreur}</Avis>}
        </Formulaire>
      )}
      {(projets.length > 1 || !seul) && (
        <Formulaire class="ajout" onEnvoi={() => void deplacer.lancer()}>
          <div class="rangee">
            <Selection libelle="Rattacher ce site à" valeur={vers} onChange={setVers} options={[...projets.map((p): [string, string] => [p.id, p.nom]), ...(seul ? [] : [["", "Un nouveau projet"] as [string, string]])]} />
            <Bouton type="submit" enCours={deplacer.enCours} disabled={vers === f.projet.id}>Déplacer</Bouton>
          </div>
          {deplacer.erreur && <Avis type="erreur">{deplacer.erreur}</Avis>}
        </Formulaire>
      )}
    </section>
  );
}

function Suppression({ f }: { f: FicheClient }) {
  const { clients } = useSession();
  const [ouvert, setOuvert] = useState(false);
  const supprimer = useAction(async () => { await envoyer("DELETE", `/api/clients/${f.id}`); await clients.recharger(); aller("/"); });
  return (
    <section class="bloc">
      <h2>Supprimer ce site</h2>
      <p class="aide">Efface la fiche, les questions, toutes les réponses et les liens de partage. Les accès clients disparaissent avec le dernier site du projet.</p>
      <div class="actions"><Bouton onClick={() => setOuvert(true)}>Supprimer {f.nom}</Bouton></div>
      {ouvert && (
        <Confirmer titre={`Supprimer ${f.nom}`} action="Supprimer définitivement" onOui={() => void supprimer.lancer()} onFermer={() => setOuvert(false)} enCours={supprimer.enCours} erreur={supprimer.erreur}>
          <p>{compter(f.questions.length, "question")} et tout leur historique seront effacés. Il faudra confirmer avec votre mot de passe ou votre clé d'accès.</p>
        </Confirmer>
      )}
    </section>
  );
}

export function PageFiche({ id }: { id: string }) {
  const { moi, clients } = useSession();
  const ressource = useDonnees<FicheClient>(`/api/clients/${id}`);
  const recharger = async (): Promise<void> => { await Promise.all([ressource.recharger(), clients.recharger()]); };
  const nom = ressource.donnees?.nom ?? clients.donnees?.find((c) => c.id === id)?.nom ?? "Client";
  useTitre(`Fiche, ${nom}`);
  return (
    <>
      <EnteteSite id={id} titre="Fiche" />
      <Attendre ressource={ressource} lignes={10}>{(f) => (
        <div class="fiche">
          <Questions f={f} recharger={recharger} />
          <Marques f={f} recharger={recharger} />
          <Rythme f={f} recharger={recharger} />
          <section class="bloc"><h2>Rapport à partager</h2><Partages id={f.id} /></section>
          <CoteClient f={f} recharger={recharger} />
          <Rattachement key={f.projet.id} f={f} recharger={recharger} />
          {moi.role === "admin" && <Suppression f={f} />}
        </div>
      )}</Attendre>
    </>
  );
}
