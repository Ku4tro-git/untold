import { useEffect, useState } from "preact/hooks";
import type { Marque } from "../../commun/detection.ts";
import { messageDe, useAction } from "../api.ts";
import { Avis, Bouton, BoutonCopier, Champ, ChampMotDePasse, Formulaire, Squelette, useTitre } from "../composants/base.tsx";
import { PiedLegal } from "../composants/cadre.tsx";
import { Logo } from "../composants/logo.tsx";
import { TexteReponse } from "../composants/texte.tsx";
import { Traits } from "../composants/traits.tsx";
import { accepter, ajouterCle, changerMotDePasse, clesDisponibles, connecter, connecterParCle, installer, lireInvitation, utiliserCode, type Invitation } from "../identite.ts";
import { prendreSecret } from "../routeur.tsx";
import { ROLES } from "../textes.ts";
import type { ComponentChildren } from "preact";

const EXEMPLE: Marque[] = [
  { id: "a", nom: "Menuiserie Tessandrel", variantes: [], domaines: [], estClient: true, casse: false },
  { id: "b", nom: "Atelier Corvéon", variantes: [], domaines: [], estClient: false, casse: false },
];

const Exemple = ({ moteur, traits, nomme, cite }: { moteur: string; traits: string; nomme: number; cite: number }) => (
  <div><dt>{moteur}</dt><dd><Traits traits={traits} libelle={`${moteur} : nommé ${nomme} fois sur 3, site cité ${cite} fois`} /><span>{nomme} sur 3</span></dd></div>
);

function Apercu() {
  return (
    <aside class="apercu" aria-label="Exemple fictif de réponse analysée">
      <p class="question">Quel menuisier choisir à Dijon pour un escalier sur mesure ?</p>
      <TexteReponse marques={EXEMPLE} sources={[]} texte={"À Dijon, la **Menuiserie Tessandrel** revient souvent pour les escaliers sur mesure en chêne. L'Atelier Corvéon est une autre adresse, plutôt pour la rénovation."} />
      <dl class="scores">
        <Exemple moteur="ChatGPT" traits="331" nomme={3} cite={2} /><Exemple moteur="Gemini" traits="100" nomme={1} cite={0} /><Exemple moteur="Claude" traits="310" nomme={2} cite={1} />
      </dl>
      <p class="discret">Exemple fictif : la même question, posée trois fois à chaque moteur</p>
    </aside>
  );
}

const Porte = ({ children }: { children: ComponentChildren }) => (
  <div class="porte">
    <main id="contenu"><Logo />{children}<PiedLegal /></main>
    <Apercu />
  </div>
);

export function Connexion({ entrer }: { entrer: () => void }) {
  const [oubli, setOubli] = useState(false);
  return oubli ? <Oubli entrer={entrer} retour={() => setOubli(false)} /> : <Identifiants entrer={entrer} oublier={() => setOubli(true)} />;
}

function Identifiants({ entrer, oublier }: { entrer: () => void; oublier: () => void }) {
  useTitre("Connexion");
  // La démonstration ne fait saisir aucun identifiant.
  const [email, setEmail] = useState(__DEMO__ ? "camille@lisiere.example" : "");
  const [motDePasse, setMotDePasse] = useState(__DEMO__ ? "demonstration" : "");
  const parMotDePasse = useAction(async () => { await connecter(email, motDePasse); entrer(); });
  const parCle = useAction(async () => { await connecterParCle(); entrer(); });
  const erreur = parMotDePasse.erreur ?? parCle.erreur;
  return (
    <Porte>
      <h1>Connexion</h1>
      <p class="chapeau">Untold compte les réponses de ChatGPT, Gemini et Claude qui nomment vos clients et citent leur site.</p>
      <Formulaire onEnvoi={() => { parCle.effacer(); void parMotDePasse.lancer(); }}>
        <Champ libelle="Adresse e-mail" type="email" valeur={email} onChange={setEmail} requis inactif={__DEMO__} maxLength={120} autocomplete="username" />
        <ChampMotDePasse valeur={motDePasse} onChange={setMotDePasse} inactif={__DEMO__} />
        {erreur && <Avis type="erreur">{erreur}</Avis>}
        <div class="actions">
          <Bouton type="submit" variante="principal" enCours={parMotDePasse.enCours}>Se connecter</Bouton>
          {clesDisponibles() && <Bouton enCours={parCle.enCours} onClick={() => { parMotDePasse.effacer(); void parCle.lancer(); }}>Utiliser une clé d'accès</Bouton>}
        </div>
      </Formulaire>
      <button type="button" class="lien" onClick={oublier}>Mot de passe oublié</button>
    </Porte>
  );
}

function Oubli({ entrer, retour }: { entrer: () => void; retour: () => void }) {
  useTitre("Mot de passe oublié");
  const [code, setCode] = useState("");
  const envoi = useAction(async () => { await utiliserCode(code); entrer(); });
  return (
    <Porte>
      <h1>Mot de passe oublié</h1>
      <p class="chapeau">Un administrateur de votre agence peut vous envoyer un lien pour en choisir un autre. Un de vos codes de secours permet de le faire tout de suite.</p>
      <Formulaire onEnvoi={() => void envoi.lancer()}>
        <Champ libelle="Code de secours" valeur={code} onChange={setCode} requis maxLength={40} aide="L'un des huit codes notés à la création de votre accès. Il ne sert qu'une fois." />
        {envoi.erreur && <Avis type="erreur">{envoi.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={envoi.enCours}>Utiliser ce code</Bouton><Bouton variante="lien" onClick={retour}>Retour</Bouton></div>
      </Formulaire>
    </Porte>
  );
}

export function CodesSecours({ codes, continuer }: { codes: string[]; continuer: () => void }) {
  const texte = `Codes de secours Untold\n${codes.join("\n")}\n`;
  const telecharger = (): void => {
    const url = URL.createObjectURL(new Blob([texte], { type: "text/plain" }));
    const lien = Object.assign(document.createElement("a"), { href: url, download: "codes-de-secours-untold.txt" });
    lien.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      <p>Gardez ces huit codes hors de cet appareil. Si vous oubliez votre mot de passe, un seul suffit pour en choisir un autre. Ils ne seront plus affichés.</p>
      <ul class="codes">{codes.map((code) => <li key={code}>{code}</li>)}</ul>
      <div class="actions"><BoutonCopier texte={texte}>Copier</BoutonCopier><Bouton onClick={telecharger}>Télécharger</Bouton></div>
      <div class="actions"><Bouton variante="principal" onClick={continuer}>J'ai rangé mes codes</Bouton></div>
    </>
  );
}

const PageCodes = ({ codes, continuer }: { codes: string[]; continuer: () => void }) => (
  <Porte><h1>Vos codes de secours</h1><CodesSecours codes={codes} continuer={continuer} /></Porte>
);

export function Installation({ entrer }: { entrer: () => void }) {
  useTitre("Installation");
  const [v, setV] = useState(() => ({ code: prendreSecret(), nom: "", email: "", motDePasse: "" }));
  const changer = (n: Partial<typeof v>): void => setV((a) => ({ ...a, ...n }));
  const [codes, setCodes] = useState<string[] | null>(null);
  const creer = useAction(async () => setCodes(await installer({ ...v, code: v.code.trim() })));
  if (codes) return <PageCodes codes={codes} continuer={entrer} />;
  return (
    <Porte>
      <h1>Installation</h1>
      <p class="chapeau">Créez le compte administrateur. Le code ne sert qu'une fois.</p>
      <Formulaire onEnvoi={() => void creer.lancer()}>
        <Champ libelle="Code d'installation" valeur={v.code} onChange={(code) => changer({ code })} requis maxLength={200} aide="Celui que vous avez enregistré chez Cloudflare dans le secret CODE_INSTALLATION." />
        <Champ libelle="Votre nom" valeur={v.nom} onChange={(nom) => changer({ nom })} requis maxLength={60} autocomplete="name" />
        <Champ libelle="Adresse e-mail" type="email" valeur={v.email} onChange={(email) => changer({ email })} requis maxLength={120} autocomplete="username" />
        <ChampMotDePasse valeur={v.motDePasse} onChange={(motDePasse) => changer({ motDePasse })} nouveau />
        {creer.erreur && <Avis type="erreur">{creer.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={creer.enCours}>Créer mon accès</Bouton></div>
      </Formulaire>
    </Porte>
  );
}

export function PageInvitation({ entrer }: { entrer: () => void }) {
  useTitre("Invitation");
  const [jeton] = useState(prendreSecret);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [refus, setRefus] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const envoi = useAction(async () => setCodes(await accepter(jeton, invitation!.motDePasse ? null : email, motDePasse)));
  useEffect(() => {
    if (!jeton) { setRefus("Ce lien est incomplet ou a déjà été ouvert dans cet onglet. Rouvrez-le depuis le message reçu."); return; }
    lireInvitation(jeton).then(setInvitation, (e: unknown) => setRefus(messageDe(e)));
  }, [jeton]);
  if (codes) return <PageCodes codes={codes} continuer={entrer} />;
  if (refus) return <Porte><h1>Lien refusé</h1><Avis type="erreur">{refus}</Avis></Porte>;
  if (!invitation) return <Porte><h1>Invitation</h1><Squelette lignes={3} /></Porte>;
  const { nom, role, client, motDePasse: retrouver } = invitation;
  return (
    <Porte>
      <h1>{retrouver ? "Nouveau mot de passe" : `Accès de ${nom}`}</h1>
      <p class="chapeau">{retrouver ? `Pour le compte de ${nom}. Ses sessions se ferment, ses clés d'accès et ses anciens codes de secours ne serviront plus.`
        : `Compte ${ROLES[role].toLowerCase()}${client ? `, ${client}` : ""}. Choisissez l'adresse et le mot de passe qui vous serviront à vous connecter.`}</p>
      <Formulaire onEnvoi={() => void envoi.lancer()}>
        <Champ libelle="Adresse e-mail" type="email" valeur={retrouver ? invitation.email ?? "" : email} onChange={setEmail} requis={!retrouver} inactif={retrouver} maxLength={120} autocomplete="username" />
        <ChampMotDePasse valeur={motDePasse} onChange={setMotDePasse} nouveau />
        {envoi.erreur && <Avis type="erreur">{envoi.erreur}</Avis>}
        <div class="actions"><Bouton type="submit" variante="principal" enCours={envoi.enCours}>{retrouver ? "Enregistrer" : "Créer mon accès"}</Bouton></div>
      </Formulaire>
    </Porte>
  );
}

export function Recuperation({ entrer }: { entrer: () => void }) {
  useTitre("Nouveau mot de passe");
  const [motDePasse, setMotDePasse] = useState("");
  const changer = useAction(async () => { await changerMotDePasse(motDePasse); entrer(); });
  const parCle = useAction(async () => { await ajouterCle(); entrer(); });
  const erreur = changer.erreur ?? parCle.erreur;
  return (
    <Porte>
      <h1>Nouveau mot de passe</h1>
      <p class="chapeau">Code accepté. Vous avez quinze minutes pour choisir un mot de passe ou enregistrer une clé d'accès sur cet appareil.</p>
      <Formulaire onEnvoi={() => { parCle.effacer(); void changer.lancer(); }}>
        <ChampMotDePasse valeur={motDePasse} onChange={setMotDePasse} nouveau />
        {erreur && <Avis type="erreur">{erreur}</Avis>}
        <div class="actions">
          <Bouton type="submit" variante="principal" enCours={changer.enCours}>Enregistrer et entrer</Bouton>
          {clesDisponibles() && <Bouton enCours={parCle.enCours} onClick={() => { changer.effacer(); void parCle.lancer(); }}>Enregistrer une clé d'accès</Bouton>}
        </div>
      </Formulaire>
    </Porte>
  );
}
