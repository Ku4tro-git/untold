// Ce que le site du client laisse lire aux robots des trois moteurs, d'après son fichier robots.txt.

import { useState } from "preact/hooks";
import { FICHES, MOTEURS } from "../../commun/moteurs.ts";
import { ROBOTS, type UsageRobot } from "../../commun/robots.ts";
import type { ControleAcces, VueAcces } from "../../commun/types.ts";
import { envoyer, useAction, useDonnees } from "../api.ts";
import { Attendre, Avis, Bouton, Selection, useAnnonce, useTitre } from "../composants/base.tsx";
import { EnteteSite, useSession } from "../composants/cadre.tsx";
import { avecLogos, NomMoteur } from "../composants/moteur.tsx";
import { LienExterne } from "../composants/texte.tsx";
import { useSite } from "../filtres.tsx";
import { compter, dateHeure, enumerer } from "../format.ts";
import { Lien } from "../routeur.tsx";
import { VuesSources } from "./sources.tsx";

const USAGES: Record<UsageRobot, string> = {
  reponse: "Indexe les pages citables dans les réponses", visite: "Ouvre une page à la demande d'une personne", entrainement: "Collecte des textes pour entraîner les modèles",
  reglage: "Permet à Gemini d'employer les pages, comme source et pour son entraînement",
};
/** Ces deux entrées ne se comportent pas comme les autres, d'après leur éditeur. */
const PRECISIONS: Record<string, string> = {
  "ChatGPT-User": "OpenAI prévient qu'il peut ne pas suivre robots.txt",
  "Google-Extended": "Un réglage lu par les robots de Google, pas un robot à part",
};

type RegleLue = ControleAcces["regles"][number];
const acces = (l: RegleLue): string => (l.permis ? (l.accueil ? "Autorisé" : "Sauf la page d'accueil") : l.accueil ? "Page d'accueil seule" : "Bloqué");

function Resultat({ c }: { c: ControleAcces }) {
  if (c.robots === "ailleurs") {
    return <Avis type="attention">{c.domaine} renvoie vers {c.vers}, un domaine absent de la fiche. Untold n'est pas allé plus loin. Une fois ce domaine ajouté à la marque du client, la vérification pourra le lire.</Avis>;
  }
  if (c.robots === "illisible") {
    return <Avis type="attention">{c.domaine} n'a pas donné son fichier robots.txt{c.statut ? ` (erreur ${c.statut})` : ", ou trop lentement"}. Tant que cette erreur dure, un robot prudent s'abstient de lire le site.</Avis>;
  }
  const bloques = ROBOTS.filter((r) => (r.usage === "reponse" || r.usage === "reglage") && c.regles.some((l) => l.robot === r.nom && !l.permis));
  const moteurs = [...new Set(bloques.map((r) => FICHES[r.moteur].nom))];
  return (
    <>
      {bloques.length > 0 && <Avis type="attention">{enumerer(bloques.map((r) => r.nom))} {bloques.length > 1 ? "sont bloqués" : "est bloqué"} : {avecLogos(enumerer(moteurs))} ne {moteurs.length > 1 ? "peuvent" : "peut"} pas s'appuyer sur les pages de ce site.</Avis>}
      <section class="bloc">
        <h2 class="invisible">Robots</h2>
        <table class="liste robots" style={{ "--colonnes": 1 }}>
          <thead><tr><th scope="col">Robot</th><th scope="col">Ce qu'il fait</th><th scope="col">Accès au site</th></tr></thead>
          {MOTEURS.map((m) => (
            <tbody key={m}>
              <tr class="groupe-moteur"><th scope="rowgroup" colSpan={3}><NomMoteur moteur={m} /></th></tr>
              {ROBOTS.filter((r) => r.moteur === m).map((r) => {
                const l = c.regles.find((x) => x.robot === r.nom);
                return (
                  <tr key={r.nom}>
                    <td class="principal">{r.nom}</td>
                    <td>{USAGES[r.usage]}{PRECISIONS[r.nom] && <span class="discret sous">{PRECISIONS[r.nom]}</span>}</td>
                    <td>{l && <><strong class={l.permis ? undefined : "bloque"}>{acces(l)}</strong><span class="discret sous">{l.nomme ? "Règle à son nom" : l.interdits > 0 ? "Règle générale" : "Aucune règle"}{l.permis && l.interdits > 0 ? `, ${compter(l.interdits, "chemin interdit", "chemins interdits")}` : ""}</span></>}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </section>
      <section class="bloc">
        <h2>Autres fichiers</h2>
        <ul class="lignes">
          <li><span><strong>robots.txt</strong><span class="discret">{c.robots === "lu" ? <LienExterne url={`https://${c.domaine}/robots.txt`}>Lire le fichier</LienExterne> : "Absent : tout le site est ouvert aux robots"}</span></span></li>
          <li><span><strong>Plan du site</strong><span class="discret">{c.plans.length === 0 ? "Aucun annoncé dans robots.txt" : c.plans.slice(0, 3).map((p) => <LienExterne key={p} url={p}>{p}</LienExterne>)}</span></span></li>
          <li><span><strong>llms.txt</strong><span class="discret">{c.llms ? "Présent" : "Absent, ce fichier reste facultatif"}</span></span></li>
        </ul>
        <p class="discret note">Vérifié le {dateHeure(c.date)}. Un pare-feu peut aussi arrêter un robot que robots.txt autorise : ce contrôle ne le voit pas.</p>
      </section>
    </>
  );
}

export function PageRobots({ id }: { id: string }) {
  const agence = useSession().moi.role !== "client";
  const site = useSite(id);
  const annoncer = useAnnonce();
  const ressource = useDonnees<VueAcces>(`/api/clients/${id}/acces`);
  const [choisi, setChoisi] = useState<string | null>(null);
  const domaines = ressource.donnees?.domaines ?? [];
  const domaine = choisi ?? ressource.donnees?.controle?.domaine ?? domaines[0];
  const verifier = useAction(async () => { await envoyer("POST", `/api/clients/${id}/acces`, { domaine }); await ressource.recharger(); annoncer(`${domaine} vérifié à l'instant`); });
  useTitre(`Accès des IA, ${site?.nom ?? ""}`);
  return (
    <>
      <EnteteSite id={id} titre="Sources">{agence && domaine && <Bouton variante="principal" enCours={verifier.enCours} onClick={() => void verifier.lancer()}>Vérifier {domaine}</Bouton>}</EnteteSite>
      <VuesSources id={id} ici="robots" />
      {agence && domaines.length > 1 && <div class="filtres"><Selection discret libelle="Domaine à vérifier" valeur={domaine!} onChange={setChoisi} options={domaines.map((d): [string, string] => [d, d])} /></div>}
      {verifier.erreur && <Avis type="erreur">{verifier.erreur}</Avis>}
      <Attendre ressource={ressource} lignes={6}>{(v) => v.controle ? <Resultat c={v.controle} /> : (
        <div class="vide">{domaines.length === 0
          ? <><p>Aucun site n'est enregistré pour cette marque</p>{agence && <Lien class="lien" vers={`/clients/${id}/fiche`}>L'ajouter dans la fiche</Lien>}</>
          : <p>{agence ? "Pas encore vérifié. Untold lira robots.txt et llms.txt sur le site, sans appel payant." : "Pas encore vérifié"}</p>}</div>
      )}</Attendre>
    </>
  );
}
