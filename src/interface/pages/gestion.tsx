import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { FICHES, MOTEURS, type MoteurId, type ReglageMoteur } from "../../commun/moteurs.ts";
import type { LigneJournal, Role, VueCompte, VueDepenses, VueEquipe, VueReglages } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, BoutonCopier, Case, Champ, ChampMotDePasse, Dialogue, Formulaire, Selection, useAnnonce, useTitre } from "../composants/base.tsx";
import { parProjet, useSession } from "../composants/cadre.tsx";
import { NomMoteur } from "../composants/moteur.tsx";
import { LienExterne } from "../composants/texte.tsx";
import { nommerSite } from "../filtres.tsx";
import { argent, compter, dateCourte, dateHeure, dateLongue, heureSeule, nomDuMois, nombre, typo } from "../format.ts";
import { ajouterCle, changerMotDePasse, clesDisponibles, oublier } from "../identite.ts";
import { lienComplet } from "../routeur.tsx";
import { erreurMoteur, raconter, ROLES } from "../textes.ts";
import { apparence, changerApparence, type Apparence } from "../theme.ts";
import { CodesSecours } from "./acces.tsx";
import { ReglagesGoogle } from "./google.tsx";

// Dépenses

/** Le mois sur une seule règle : dépensé, prévu au rythme actuel, plafond. */
function Regle({ d, courant }: { d: VueDepenses; courant: boolean }) {
  const bout = Math.max(d.plafond, d.total, courant ? d.prevu : 0, 0.01);
  const place = (montant: number): string => `${(montant / bout) * 100}%`;
  const trop = d.prevu > d.plafond;
  return (
    <section class="bloc regle">
      <p><strong>{argent(d.total)}</strong> dépensés en {nomDuMois(d.mois)}, sur un plafond de {argent(d.plafond)}</p>
      <div class="piste" role="img" aria-label={`${argent(d.total)} dépensés sur ${argent(d.plafond)}`}>
        <span class="faite" style={{ width: place(d.total) }} />
        {courant && <span class="repere" style={{ left: place(d.prevu) }} />}
        {d.plafond < bout && <span class="repere plafond" style={{ left: place(d.plafond) }} />}
      </div>
      {courant && <p class={trop ? "prevu alerte" : "prevu"} style={{ marginLeft: `min(${place(d.prevu)}, calc(100% - 22em))` }}>{argent(d.prevu)} prévus par mois au rythme actuel{trop ? ". Des relevés seront coupés" : ""}</p>}
    </section>
  );
}

export function PageDepenses() {
  useTitre("Dépenses");
  const [mois, setMois] = useState("");
  const sites = useSession().clients.donnees ?? [];
  const nommer = (id: string, nom: string | null): string => {
    const site = sites.find((c) => c.id === id);
    return site ? nommerSite(site, sites) : (nom ?? "Site supprimé");
  };
  const ressource = useDonnees<VueDepenses>(`/api/depenses${mois ? `?mois=${mois}` : ""}`);
  return (
    <>
      <header class="entete"><h1>Dépenses</h1></header>
      <Attendre ressource={ressource} lignes={6}>{(d) => {
        const clients = [...new Set(d.lignes.map((l) => l.clientId))].map((id) => {
          const lignes = d.lignes.filter((l) => l.clientId === id);
          return { id, nom: nommer(id, lignes[0]!.client), lignes, total: lignes.reduce((t, l) => t + l.cout, 0) };
        }).sort((a, b) => b.total - a.total);
        const sommet = Math.max(...d.historique.map((h) => h.cout), 0.01);
        return (
          <>
            <Regle d={d} courant={d.historique.length === 0 || d.mois === d.historique.at(-1)!.mois} />
            <section class="bloc">
              <h2>Par site</h2>
              {clients.length === 0 ? <p class="discret">Aucun appel en {nomDuMois(d.mois)}</p> : (
                <table class="liste" style={{ "--colonnes": MOTEURS.length + 1 }}>
                  <thead><tr><th scope="col">Site</th><th scope="col" class="droite grand-ecran">Appels</th><th scope="col" class="droite grand-ecran">Recherches web</th>{MOTEURS.map((m) => <th scope="col" class="droite" key={m}><NomMoteur moteur={m} /></th>)}<th scope="col" class="droite">Total</th></tr></thead>
                  <tbody>{clients.map((c) => {
                    const [appels, recherches] = [c.lignes.reduce((t, l) => t + l.appels, 0), c.lignes.reduce((t, l) => t + l.recherches, 0)];
                    return (
                      <tr key={c.id}><td class="principal">{c.nom}<span class="discret petit-ecran">{compter(appels, "appel")}, {compter(recherches, "recherche web", "recherches web")}</span></td>
                        <td class="droite grand-ecran">{nombre(appels)}</td><td class="droite grand-ecran">{nombre(recherches)}</td>
                        {MOTEURS.map((m) => <td class="droite" key={m}>{argent(c.lignes.find((l) => l.moteur === m)?.cout ?? 0)}</td>)}
                        <td class="droite"><strong>{argent(c.total)}</strong></td></tr>
                    );
                  })}</tbody>
                </table>
              )}
              <p class="discret note">Montants comptés à chaque appel, aux tarifs de la page Réglages. Chaque fournisseur vous facture directement, et sa facture fait foi.</p>
            </section>
            {d.historique.length > 1 && (
              <section class="bloc"><h2>Mois par mois</h2><ul class="mois">{[...d.historique].reverse().map((h) => (
                <li key={h.mois}><button type="button" class="lien" aria-pressed={h.mois === d.mois} onClick={() => setMois(h.mois)}>{nomDuMois(h.mois)}</button><span class="piste"><span class="faite" style={{ width: `${(h.cout / sommet) * 100}%` }} /></span><span class="droite">{argent(h.cout)}</span></li>
              ))}</ul></section>
            )}
          </>
        );
      }}</Attendre>
    </>
  );
}

// Réglages

type Verdict = { valide: boolean; code: string | null };

function FicheMoteur({ moteur, r, cle, recharger }: { moteur: MoteurId; r: ReglageMoteur; cle: boolean; recharger: () => Promise<void> }) {
  const fiche = FICHES[moteur];
  const annoncer = useAnnonce();
  const [s, setS] = useState({ ...r, entree: String(r.entree), sortie: String(r.sortie), recherche: String(r.recherche), offertes: String(r.offertes) });
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const connu = fiche.modeles.some((m) => m.id === s.modele);
  const [libre, setLibre] = useState(!connu);
  const changer = (n: Partial<typeof s>): void => setS((a) => ({ ...a, ...n }));
  const lire = (v: string): number => Number(v.replace(",", "."));
  const choisir = (id: string): void => {
    // Les tarifs du modèle précédent ne valent pas pour un autre : à renseigner.
    if (id === "autre") { setLibre(true); changer({ modele: "", entree: "", sortie: "" }); return; }
    const modele = fiche.modeles.find((m) => m.id === id)!;
    setLibre(false);
    changer({ modele: id, entree: String(modele.entree), sortie: String(modele.sortie) });
  };
  const enregistrer = useAction(async () => {
    await envoyer("PATCH", "/api/reglages", { moteurs: { [moteur]: { ...s, entree: lire(s.entree), sortie: lire(s.sortie), recherche: lire(s.recherche), offertes: lire(s.offertes) } } });
    annoncer(`${fiche.nom} enregistré`);
    await recharger();
  });
  const verifier = useAction(async () => setVerdict(await envoyer<Verdict>("POST", `/api/reglages/cles/${moteur}`)));
  return (
    <section class="bloc">
      <h2><NomMoteur moteur={moteur} /></h2>
      <p class="aide">{cle ? <>Clé API enregistrée sur le serveur. <Bouton variante="lien" enCours={verifier.enCours} onClick={() => void verifier.lancer()}>Vérifier la clé</Bouton></> : <>Clé API absente. <LienExterne url={fiche.console}>La créer chez {fiche.editeur}</LienExterne>, puis l'enregistrer chez Cloudflare dans le secret {fiche.secret}</>}</p>
      {verdict && (verdict.valide ? <Avis>Clé acceptée par {fiche.editeur}.</Avis> : <Avis type="erreur">{erreurMoteur(moteur, verdict.code ?? "requete")}</Avis>)}
      {verifier.erreur && <Avis type="erreur">{verifier.erreur}</Avis>}
      <Formulaire onEnvoi={() => void enregistrer.lancer()}>
        <div class="grille-champs">
          <Selection libelle="Modèle" valeur={libre ? "autre" : s.modele} onChange={choisir} options={[...fiche.modeles.map((m): [string, string] => [m.id, `${m.id}, ${m.note}`]), ["autre", "Autre modèle"]]} />
          {libre && <Champ libelle="Nom exact du modèle" valeur={s.modele} onChange={(v) => changer({ modele: v })} requis aide="Renseignez aussi ses tarifs ci-dessous." />}
          <Selection libelle="Recherches web par réponse" valeur={String(s.recherchesMax)} onChange={(v) => changer({ recherchesMax: Number(v) })} options={Array.from({ length: 10 }, (_, i): [string, string] => [String(i + 1), `${i + 1} au maximum`])} {...(moteur === "gemini" && { aide: "Google n'accepte pas cette limite." })} />
        </div>
        <Case libelle="Autoriser la recherche web" cochee={s.rechercheWeb} onChange={(v) => changer({ rechercheWeb: v })}
          aide={moteur !== "gemini" ? "Sans elle, le moteur répond de mémoire et ne cite aucune source." : "Coupée au départ : les conditions de Google interdisent d'analyser ou de collecter les réponses appuyées sur sa recherche. À vous de décider, après les avoir lues."} />
        {moteur === "gemini" && <p class="aide"><LienExterne url="https://ai.google.dev/gemini-api/terms#grounding-with-google-search">Conditions de Google sur la recherche dans Gemini</LienExterne></p>}
        <details class="tarifs" open={libre}><summary>Tarifs utilisés pour compter la dépense</summary>
          <div class="grille-champs">
            <Champ libelle="Jetons lus" type="number" pas={0.001} min={0.001} requis suffixe="$ le million" valeur={s.entree} onChange={(v) => changer({ entree: v })} />
            <Champ libelle="Jetons écrits" type="number" pas={0.001} min={0.001} requis suffixe="$ le million" valeur={s.sortie} onChange={(v) => changer({ sortie: v })} />
            <Champ libelle="Recherches web" type="number" pas={0.01} min={0} requis suffixe="$ les mille" valeur={s.recherche} onChange={(v) => changer({ recherche: v })} />
            <Champ libelle="Recherches offertes par mois" type="number" pas={1} min={0} requis valeur={s.offertes} onChange={(v) => changer({ offertes: v })} />
          </div>
        </details>
        {enregistrer.erreur && <Avis type="erreur">{enregistrer.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" enCours={enregistrer.enCours}>Enregistrer {fiche.nom}</Bouton></div>
      </Formulaire>
    </section>
  );
}

function General({ v, recharger }: { v: VueReglages; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  const [agence, setAgence] = useState(v.agence);
  const [plafond, setPlafond] = useState(String(v.plafond));
  const [retention, setRetention] = useState(String(v.retention));
  const [sentiment, setSentiment] = useState(v.sentiment);
  const enregistrer = useAction(async () => {
    await envoyer("PATCH", "/api/reglages", { agence, sentiment, plafond: Number(plafond.replace(",", ".")), retention: Number(retention) });
    annoncer("Réglages enregistrés");
    await recharger();
  });
  const eco = useAction(async () => {
    const moteurs = Object.fromEntries(MOTEURS.map((m) => {
      const modele = FICHES[m].modeles.find((x) => x.id === FICHES[m].economique)!;
      return [m, { ...v.moteurs[m], modele: modele.id, entree: modele.entree, sortie: modele.sortie }];
    }));
    await envoyer("PATCH", "/api/reglages", { moteurs });
    annoncer("Modèles économiques choisis pour les trois moteurs");
    await recharger();
  });
  return (
    <section class="bloc">
      <h2>Général</h2>
      <Formulaire onEnvoi={() => void enregistrer.lancer()}>
        <div class="grille-champs">
          <Champ libelle="Plafond général" type="number" min={0} pas={1} suffixe="$ par mois" valeur={plafond} onChange={setPlafond} requis aide="Une fois atteint, aucun appel payant ne part avant le mois suivant." />
          <Champ libelle="Nom de l'agence" valeur={agence} onChange={setAgence} maxLength={80} aide="Affiché sur les rapports partagés." />
          <Selection libelle="Conservation des textes" valeur={retention} onChange={setRetention} options={[["90", "90 jours"], ["180", "6 mois"], ["365", "1 an"], ["730", "2 ans"]]} aide="Ensuite les textes s'effacent, les mesures restent." />
        </div>
        <Case libelle="Lire le ton des réponses" cochee={sentiment} onChange={setSentiment} aide="Un modèle économique relit les phrases qui nomment le client, huit réponses par appel, et compare leurs affirmations à son site. Environ 0,01 $ pour 200 réponses, compté dans les plafonds." />
        {enregistrer.erreur && <Avis type="erreur">{enregistrer.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={enregistrer.enCours}>Enregistrer</Bouton></div>
      </Formulaire>
      <p class="aide">Base de données : {nombre(v.base.octets / 1e6)} Mo sur {nombre(v.base.maximum / 1e6)}, {compter(v.base.reponses, "réponse")}. À 80 %, les textes les plus anciens s'effacent d'eux-mêmes, sauf ceux du dernier mois.</p>
      <p class="aide">Pour dépenser moins : <Bouton variante="lien" enCours={eco.enCours} onClick={() => void eco.lancer()}>Choisir les modèles économiques</Bouton>. Leurs réponses ressemblent moins à celles des applications grand public.</p>
      {eco.erreur && <Avis type="erreur">{eco.erreur}</Avis>}
    </section>
  );
}

export function PageReglages() {
  useTitre("Réglages");
  const ressource = useDonnees<VueReglages>("/api/reglages");
  return (
    <>
      <header class="entete"><h1>Réglages</h1></header>
      <Attendre ressource={ressource} lignes={10}>{(v) => (
        <div class="fiche">
          <General key={JSON.stringify([v.agence, v.plafond, v.retention, v.sentiment])} v={v} recharger={ressource.recharger} />
          {MOTEURS.map((m) => <FicheMoteur key={m + JSON.stringify(v.moteurs[m])} moteur={m} r={v.moteurs[m]} cle={v.cles[m]} recharger={ressource.recharger} />)}
          <ReglagesGoogle />
        </div>
      )}</Attendre>
    </>
  );
}

// Équipe et accès

const LienSecret = ({ lien, fermer, children }: { lien: string; fermer: () => void; children: ComponentChildren }) => (
  <>
    <div class="secret"><p>{children}</p><code>{lien}</code><BoutonCopier texte={lien}>Copier le lien</BoutonCopier></div>
    <div class="actions"><Bouton onClick={fermer}>Terminé</Bouton></div>
  </>
);

function Inviter({ onFermer, recharger }: { onFermer: () => void; recharger: () => Promise<void> }) {
  const { clients } = useSession();
  const [nom, setNom] = useState("");
  const [role, setRole] = useState<Role>("membre");
  const [projetId, setProjetId] = useState("");
  const [lien, setLien] = useState<string | null>(null);
  const inviter = useAction(async () => {
    const { jeton } = await envoyer<{ jeton: string }>("POST", "/api/equipe/invitations", { nom, role, projetId: role === "client" ? projetId || null : null });
    setLien(lienComplet(`/invitation/${jeton}`));
    await recharger();
  });
  return (
    <Dialogue titre={lien ? "Lien d'invitation" : "Inviter une personne"} onFermer={onFermer}>
      {lien ? (
        <LienSecret lien={lien} fermer={onFermer}>Envoyez ce lien à {nom}. Il sert une seule fois, dans les trois jours, et ne sera plus affiché.</LienSecret>
      ) : (
        <Formulaire onEnvoi={() => void inviter.lancer()}>
          <Champ libelle="Nom" valeur={nom} onChange={setNom} requis maxLength={60} />
          <Selection libelle="Accès" valeur={role} onChange={setRole} options={[["membre", "Membre : clients, questions et relevés"], ["client", "Client : lecture seule de son projet"], ["admin", "Administrateur : tout, y compris le budget"]]} />
          {role === "client" && <Selection libelle="Projet consulté" valeur={projetId} onChange={setProjetId} options={[["", "Choisir"], ...parProjet(clients.donnees ?? []).map((p): [string, string] => [p.id, p.nom])]} />}
          {inviter.erreur && <Avis type="erreur">{inviter.erreur}</Avis>}
          <div class="actions"><Bouton type="submit" variante="principal" enCours={inviter.enCours}>Créer l'invitation</Bouton><Bouton variante="lien" onClick={onFermer}>Annuler</Bouton></div>
        </Formulaire>
      )}
    </Dialogue>
  );
}

type CompteEquipe = VueEquipe["comptes"][number];

/** Trois gestes sur le compte d'une autre personne, chacun avec sa conséquence. */
function Gerer({ compte, fermer, recharger }: { compte: CompteEquipe; fermer: () => void; recharger: () => Promise<void> }) {
  const [lien, setLien] = useState<string | null>(null);
  const [suppression, setSuppression] = useState(false);
  const reinitialiser = useAction(async () => {
    const { jeton } = await envoyer<{ jeton: string }>("POST", `/api/equipe/${compte.id}/mot-de-passe`);
    setLien(lienComplet(`/invitation/${jeton}`));
    await recharger();
  });
  const basculer = useAction(async () => { await envoyer("PATCH", `/api/equipe/${compte.id}`, { actif: !compte.actif }); fermer(); await recharger(); });
  const supprimer = useAction(async () => { await envoyer("DELETE", `/api/equipe/${compte.id}`); fermer(); await recharger(); });
  const erreur = reinitialiser.erreur ?? basculer.erreur ?? supprimer.erreur;
  if (lien) {
    return <Dialogue titre="Lien de nouveau mot de passe" onFermer={fermer}><LienSecret lien={lien} fermer={fermer}>Envoyez ce lien à {compte.nom}. Il sert une seule fois, dans les 24 heures, et ne sera plus affiché. Ses clés d'accès et ses codes de secours seront remplacés en même temps.</LienSecret></Dialogue>;
  }
  return (
    <Dialogue titre={compte.nom} onFermer={fermer}>
      {erreur && <Avis type="erreur">{erreur}</Avis>}
      <ul class="lignes gestes">
        {compte.actif && <li><span>Mot de passe oublié<span class="discret">Un lien lui permet d'en choisir un autre, sans que vous le voyiez.</span></span><Bouton enCours={reinitialiser.enCours} onClick={() => void reinitialiser.lancer()}>Créer un lien</Bouton></li>}
        <li><span>{compte.actif ? "Accès ouvert" : "Accès désactivé"}<span class="discret">{compte.actif ? "Désactiver ferme ses sessions et annule ses invitations et ses liens de partage." : "Réactiver lui rend l'accès avec le même mot de passe."}</span></span><Bouton enCours={basculer.enCours} onClick={() => void basculer.lancer()}>{compte.actif ? "Désactiver" : "Réactiver"}</Bouton></li>
        <li><span>Suppression<span class="discret">Efface le compte, ses invitations et ses liens de partage. Ses actions restent dans le journal.</span></span>
          {suppression ? <Bouton variante="danger" enCours={supprimer.enCours} onClick={() => void supprimer.lancer()}>Confirmer la suppression</Bouton> : <Bouton onClick={() => setSuppression(true)}>Supprimer</Bouton>}</li>
      </ul>
    </Dialogue>
  );
}

export function PageEquipe() {
  useTitre("Équipe et accès");
  const ressource = useDonnees<VueEquipe>("/api/equipe");
  const [inviter, setInviter] = useState(false);
  const [cible, setCible] = useState<CompteEquipe | null>(null);
  const annuler = useAction(async (id: string) => { await envoyer("DELETE", `/api/equipe/invitations/${id}`); await ressource.recharger(); });
  return (
    <>
      <header class="entete"><h1>Équipe et accès</h1><Bouton variante="principal" onClick={() => setInviter(true)}>Inviter une personne</Bouton></header>
      {annuler.erreur && <Avis type="erreur">{annuler.erreur}</Avis>}
      <Attendre ressource={ressource}>{(v) => (
        <div class="fiche">
          <section class="bloc"><h2>Comptes</h2><ul class="lignes">{v.comptes.map((c) => (
            <li key={c.id}><span><strong>{c.nom}{c.moi ? " (vous)" : ""}</strong><span class="discret">{ROLES[c.role]}{c.client ? `, ${c.client}` : ""}{c.email ? `, ${c.email}` : ""}. {!c.actif ? "Accès désactivé" : c.vu ? `Dernière connexion le ${dateHeure(c.vu)}` : "Jamais connecté"}</span></span>
              {!c.moi && <Bouton variante="lien" onClick={() => setCible(c)}>Gérer</Bouton>}</li>
          ))}</ul></section>
          {v.invitations.length > 0 && <section class="bloc"><h2>Liens en attente</h2><ul class="lignes">{v.invitations.map((i) => (
            <li key={i.id}><span><strong>{i.nom}</strong><span class="discret">{i.motDePasse ? "Nouveau mot de passe" : `Invitation, ${ROLES[i.role].toLowerCase()}`}{i.client ? `, ${i.client}` : ""}. Créé par {i.par}, expire {dateHeure(i.expire)}</span></span><Bouton variante="lien" disabled={annuler.enCours} onClick={() => void annuler.lancer(i.id)}>Annuler</Bouton></li>
          ))}</ul></section>}
        </div>
      )}</Attendre>
      {inviter && <Inviter onFermer={() => setInviter(false)} recharger={ressource.recharger} />}
      {cible && <Gerer compte={cible} fermer={() => setCible(null)} recharger={ressource.recharger} />}
    </>
  );
}

// Journal

export function PageJournal() {
  useTitre("Journal");
  const [avant, setAvant] = useState(0);
  const ressource = useDonnees<{ lignes: LigneJournal[]; suite: number | null }>(`/api/journal?avant=${avant}`);
  return (
    <>
      <header class="entete"><h1>Journal</h1></header>
      <Attendre ressource={ressource} lignes={10}>{(v) => (
        <>
          {[...new Set(v.lignes.map((l) => dateLongue(l.date)))].map((jour) => (
            <section class="bloc" key={jour}>
              <h2 class="jour">{jour}</h2>
              <table class="journal">
                <thead class="invisible"><tr><th>Heure</th><th>Action</th><th>Lieu</th></tr></thead>
                <tbody>{v.lignes.filter((l) => dateLongue(l.date) === jour).map((l) => (
                  <tr key={l.id}><td class="discret">{heureSeule(l.date)}</td><td>{typo(raconter(l))}</td><td class="discret droite">{l.origine}</td></tr>
                ))}</tbody>
              </table>
            </section>
          ))}
          <p class="discret note">Une ligne ne se modifie pas et reste un an. Le code à droite signale une connexion depuis un lieu inhabituel sans garder l'adresse IP.</p>
          <div class="actions">{avant > 0 && <Bouton onClick={() => setAvant(0)}>Revenir au début</Bouton>}{v.suite && <Bouton onClick={() => setAvant(v.suite!)}>Lignes plus anciennes</Bouton>}</div>
        </>
      )}</Attendre>
    </>
  );
}

// Compte personnel

function Adresse({ email, fermer, recharger }: { email: string; fermer: () => void; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  const [valeur, setValeur] = useState(email);
  const changer = useAction(async () => { await envoyer("PATCH", "/api/compte", { email: valeur }); fermer(); annoncer("Adresse changée"); await recharger(); });
  return (
    <Dialogue titre="Adresse de connexion" onFermer={fermer}>
      <Formulaire onEnvoi={() => void changer.lancer()}>
        <Champ libelle="Adresse e-mail" type="email" valeur={valeur} onChange={setValeur} requis maxLength={120} autocomplete="email" aide="Elle sert seulement à vous connecter : l'application n'envoie aucun message." />
        {changer.erreur && <Avis type="erreur">{changer.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={changer.enCours}>Changer l'adresse</Bouton><Bouton variante="lien" onClick={fermer}>Annuler</Bouton></div>
      </Formulaire>
    </Dialogue>
  );
}

function MotDePasse({ email, fermer, recharger }: { email: string; fermer: () => void; recharger: () => Promise<void> }) {
  const annoncer = useAnnonce();
  const [valeur, setValeur] = useState("");
  const changer = useAction(async () => { await changerMotDePasse(valeur); fermer(); annoncer("Mot de passe enregistré"); await recharger(); });
  return (
    <Dialogue titre="Nouveau mot de passe" onFermer={fermer}>
      <Formulaire onEnvoi={() => void changer.lancer()}>
        {/* Le gestionnaire de mots de passe du navigateur a besoin de savoir pour quel compte il enregistre. */}
        <input class="invisible" type="email" value={email} autocomplete="username" readOnly tabIndex={-1} aria-hidden="true" />
        <ChampMotDePasse valeur={valeur} onChange={setValeur} nouveau />
        <p class="aide">Vos autres sessions seront fermées.</p>
        {changer.erreur && <Avis type="erreur">{changer.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={changer.enCours}>Enregistrer</Bouton><Bouton variante="lien" onClick={fermer}>Annuler</Bouton></div>
      </Formulaire>
    </Dialogue>
  );
}

export function PageCompte() {
  useTitre("Mon compte");
  const { quitter } = useSession();
  const annoncer = useAnnonce();
  const ressource = useDonnees<VueCompte>("/api/compte");
  const [ouvert, setOuvert] = useState<"adresse" | "mot-de-passe" | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [theme, setTheme] = useState<Apparence>(apparence);
  const ajouter = useAction(async () => {
    await ajouterCle();
    annoncer("Clé d'accès ajoutée");
    await ressource.recharger();
  });
  const retirer = useAction(async (id: string) => { await envoyer("DELETE", `/api/compte/cles/${id.slice(0, 64)}`); await ressource.recharger(); });
  const seulement = useAction(async () => { await envoyer("DELETE", "/api/compte/mot-de-passe"); annoncer("Mot de passe retiré"); await ressource.recharger(); });
  const fermer = useAction(async (id: string, actuelle: boolean) => { await envoyer("DELETE", `/api/compte/sessions/${id}`); if (actuelle) { await oublier(); quitter(); } else await ressource.recharger(); });
  const renouveler = useAction(async () => setCodes((await envoyer<{ codes: string[] }>("POST", "/api/compte/codes")).codes));
  const erreur = ajouter.erreur ?? retirer.erreur ?? seulement.erreur ?? fermer.erreur ?? renouveler.erreur;
  return (
    <>
      <header class="entete"><h1>Mon compte</h1></header>
      {erreur && <Avis type="erreur">{erreur}</Avis>}
      <Attendre ressource={ressource}>{(v) => (
        <div class="fiche">
          <section class="bloc"><h2>Identifiants</h2><ul class="lignes">
            <li><span>Adresse e-mail<span class="discret">{v.email ?? "Aucune"}</span></span><Bouton variante="lien" onClick={() => setOuvert("adresse")}>Modifier</Bouton></li>
            <li><span>Mot de passe<span class="discret">{v.motDePasse ? "Enregistré" : "Aucun : seules vos clés d'accès ouvrent ce compte"}</span></span>
              <span class="actions">{v.motDePasse && v.cles.length > 0 && <Bouton variante="lien" enCours={seulement.enCours} onClick={() => void seulement.lancer()}>Retirer</Bouton>}<Bouton variante="lien" onClick={() => setOuvert("mot-de-passe")}>{v.motDePasse ? "Modifier" : "En choisir un"}</Bouton></span></li>
          </ul></section>
          <section class="bloc">
            <h2>Clés d'accès</h2>
            <p class="aide">L'empreinte, le visage ou le code de l'appareil remplace le mot de passe{v.motDePasse ? ", et une fausse page de connexion ne peut rien en tirer. Sur un compte administrateur, ajoutez-en une, puis retirez le mot de passe." : "."}</p>
            {v.cles.length > 0 && <ul class="lignes">{v.cles.map((c) => (
              <li key={c.id}><span><strong>{c.nom}</strong><span class="discret">{c.synchronisee ? "Synchronisée entre vos appareils" : "Reste sur un seul appareil"}, ajoutée le {dateCourte(c.cree)}{c.utilisee ? `, utilisée ${dateHeure(c.utilisee)}` : ""}</span></span>{(v.motDePasse || v.cles.length > 1) && <Bouton variante="lien" disabled={retirer.enCours} onClick={() => void retirer.lancer(c.id)}>Retirer</Bouton>}</li>
            ))}</ul>}
            {clesDisponibles() && <div class="actions"><Bouton enCours={ajouter.enCours} onClick={() => void ajouter.lancer()}>Ajouter cet appareil</Bouton></div>}
          </section>
          <section class="bloc">
            <h2>Codes de secours</h2>
            <p class="aide">{compter(v.codes, "code restant", "codes restants")} sur 8. <Bouton variante="lien" enCours={renouveler.enCours} onClick={() => void renouveler.lancer()}>Créer de nouveaux codes</Bouton></p>
          </section>
          <section class="bloc"><h2>Sessions ouvertes</h2><ul class="lignes">{v.sessions.map((s) => (
            <li key={s.id}><span><strong>{s.appareil}{s.actuelle ? " (celle-ci)" : ""}</strong><span class="discret">Active le {dateHeure(s.vue)}</span></span><Bouton variante="lien" disabled={fermer.enCours} onClick={() => void fermer.lancer(s.id, s.actuelle)}>Fermer</Bouton></li>
          ))}</ul><p class="discret note">Une session dure 24 heures au plus et se ferme après 8 heures sans activité</p></section>
          {!__DEMO__ && <section class="bloc"><h2>Apparence</h2><Selection libelle="Thème" largeur="moyen" valeur={theme} onChange={(t) => { setTheme(t); changerApparence(t); }} options={[["auto", "Comme l'appareil"], ["clair", "Clair"], ["sombre", "Sombre"]]} /></section>}
          {ouvert === "adresse" && <Adresse email={v.email ?? ""} fermer={() => setOuvert(null)} recharger={ressource.recharger} />}
          {ouvert === "mot-de-passe" && <MotDePasse email={v.email ?? ""} fermer={() => setOuvert(null)} recharger={ressource.recharger} />}
        </div>
      )}</Attendre>
      {codes && <Dialogue titre="Nouveaux codes de secours" onFermer={() => setCodes(null)}><p>Les anciens codes ne fonctionnent plus.</p><CodesSecours codes={codes} continuer={() => { setCodes(null); void ressource.recharger(); }} /></Dialogue>}
    </>
  );
}
