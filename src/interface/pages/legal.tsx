import type { ComponentChildren } from "preact";
import { Avis, Bouton, useTitre } from "../composants/base.tsx";
import { Logo } from "../composants/logo.tsx";
import { aller, Lien } from "../routeur.tsx";

const AFaire = ({ children }: { children: ComponentChildren }) => <mark class="a-faire">[{children}]</mark>;

/** Les pages et l'API partagent la même adresse quand tout est chez Cloudflare. */
const CHEZ_GITHUB = !__PAGE__.startsWith(`${__API__}/`);

const Page = ({ titre, children }: { titre: string; children: ComponentChildren }) => {
  useTitre(titre);
  return (
    <main class="texte-legal" id="contenu">
      <Lien vers="/"><Logo /></Lien>
      <h1>{titre}</h1>
      <Avis type="attention">[À compléter et faire valider par un juriste]</Avis>
      {children}
    </main>
  );
};

export const MentionsLegales = () => (
  <Page titre="Mentions légales">
    <h2>Éditeur</h2>
    <p><AFaire>Raison sociale, forme juridique, capital, adresse du siège, numéro SIREN, numéro de TVA</AFaire></p>
    <p>Directeur de la publication : <AFaire>nom</AFaire>. Contact : <AFaire>adresse électronique et téléphone</AFaire>.</p>
    <h2>Hébergeurs</h2>
    {CHEZ_GITHUB && <p>Pages : GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis.</p>}
    <p>{CHEZ_GITHUB ? "Application" : "Pages, application"} et base de données : Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, États-Unis. <AFaire>Vérifier les adresses et les contacts à la date de publication</AFaire></p>
    <h2>Propriété intellectuelle</h2>
    <p><AFaire>Droits sur l'application, les rapports et les marques citées</AFaire></p>
    <p>ChatGPT est une marque d'OpenAI, Gemini une marque de Google et Claude une marque d'Anthropic. Aucune de ces sociétés n'édite ni ne cautionne l'application.</p>
  </Page>
);

export const Confidentialite = () => (
  <Page titre="Confidentialité">
    <h2>Responsable du traitement</h2>
    <p><AFaire>Identité et contact, délégué à la protection des données s'il existe</AFaire></p>
    <h2>Données conservées par l'application</h2>
    <p>Pour chaque compte : un nom, une adresse électronique, un rôle, la partie publique des clés d'accès, le type d'appareil et la date de dernière activité. Le mot de passe est transformé dans le navigateur et n'est jamais transmis ni conservé. L'empreinte ou le visage, demandés par une clé d'accès, restent sur l'appareil.</p>
    <p>Au choix d'un mot de passe, cinq caractères de son empreinte sont comparés à la liste des fuites connues tenue par Have I Been Pwned. Ils ne permettent pas de retrouver le mot de passe et ne sont liés à aucun compte.</p>
    <p>Le journal garde un an les actions effectuées, avec le pays et une empreinte de l'adresse IP qui ne permet pas de la relire.</p>
    <p>Une mission ou une action garde le nom de la personne qui s'en charge. L'application n'en tire ni classement ni décompte par personne.</p>
    <p>Les réponses des moteurs d'IA peuvent citer des personnes. Leur texte s'efface après la durée fixée dans les réglages, un an au départ.</p>
    <p>Quand un site est relié à Google, l'application lit dans Search Console et Google Analytics des totaux par jour, par page et par origine, sans donnée sur un visiteur en particulier. Ces lectures s'effacent après trente jours. L'accord donné chez Google est gardé chiffré jusqu'à son retrait.</p>
    <h2>Base légale et durées</h2>
    <p><AFaire>Base légale de chaque traitement, durées de conservation retenues</AFaire></p>
    <h2>Destinataires et transferts</h2>
    <p>Les questions sont envoyées à OpenAI, Google et Anthropic, sans aucune donnée sur les comptes. L'un d'eux relit les phrases qui nomment une marque pour en classer le ton, et les compare à des passages publics de son site. L'application et sa base sont hébergées par Cloudflare. {CHEZ_GITHUB && "GitHub sert les pages et enregistre à ce titre l'adresse IP des visiteurs. "}<AFaire>Contrats de sous-traitance, garanties de transfert hors de l'Union européenne</AFaire></p>
    <h2>Cookies et stockage</h2>
    <p>Aucun cookie. Une fois connecté, le navigateur garde une clé et un jeton de session, nécessaires à la connexion et effacés à la déconnexion. Le choix du thème clair ou sombre y reste aussi, avec le numéro du dernier relevé vu pour chaque site. Aucune mesure d'audience, aucun traceur publicitaire : il n'y a donc pas de bandeau.</p>
    <h2>Vos droits</h2>
    <p><AFaire>Accès, rectification, effacement, opposition, réclamation auprès de la CNIL, adresse où écrire</AFaire></p>
  </Page>
);

export const Conditions = () => (
  <Page titre="Conditions d'utilisation">
    <h2>Objet</h2>
    <p>L'application mesure la fréquence à laquelle ChatGPT, Gemini et Claude nomment une marque et citent son site, à partir de questions choisies par l'agence.</p>
    <h2>Ce que valent les mesures</h2>
    <p>Un moteur d'IA varie d'une réponse à l'autre et change sans préavis. Les relevés passent par les API des fournisseurs, dont les réponses diffèrent de celles des applications grand public. Les chiffres décrivent un échantillon et n'annoncent aucun résultat.</p>
    <h2>Accès et responsabilités</h2>
    <p><AFaire>Conditions d'accès, obligations de l'utilisateur, limites de responsabilité, suspension</AFaire></p>
    <h2>Droit applicable</h2>
    <p><AFaire>Droit applicable et juridiction compétente</AFaire></p>
  </Page>
);

export const Introuvable = () => {
  useTitre("Page introuvable");
  return (
    <div class="vide introuvable">
      <h1>Page introuvable</h1>
      <p>Rien à cette adresse. Le client ou la question a peut-être été supprimé.</p>
      <Bouton variante="principal" onClick={() => aller("/")}>Revenir aux projets</Bouton>
    </div>
  );
};
