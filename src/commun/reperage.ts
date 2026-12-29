// Repère les marques qu'un moteur nomme de lui-même, sans qu'elles figurent dans la fiche du client.
//
// Un nom est retenu quand il occupe une place de nom : en gras, en titre, en tête d'une puce ou d'une
// ligne de tableau. Une fois connu, il est cherché dans tout le texte, en gras ou non. Intertitres,
// conseils, rues, villes et sigles sont laissés ici. Un nom vu dans une seule réponse n'entre pas dans la
// liste du client : ce tri se fait dans serveur/tri.ts.

import { aplatir, estIsole, estLettre, rendreLisible, type Occurrence } from "./detection.ts";
import { RE_DOMAINE_NU, RE_MARQUEUR } from "./marqueurs.ts";

/** `k` : clé commune aux écritures du nom. `n` : nom affiché. `p` : position de la première mention. */
export type NomVu = { k: string; n: string; p: number };
export type NomConnu = { cle: string; nom: string; ecarte: boolean };

const NOMS_MAX = 40;
const lexique = (texte: string): Set<string> => new Set(texte.trim().split(/\s+/));

const LIAISONS = lexique("de du des d l la le les et en a au aux y by and of the for pour sur chez");
/** Mots d'intertitre. Un nom qui n'a rien d'autre n'est pas une marque. Le pluriel est compris. */
const COMMUNS = lexique(`
  conseil avantage inconvenient atout prix tarif tarification cout budget devis delai garantie experience expertise certification avis
  qualite localisation adresse telephone horaire specialite specialisation point fort faible force faiblesse limite note notation resume
  conclusion important attention astuce etape critere materiau style service disponibilite reputation option bref contact coordonnee site
  internet web source pourquoi comment ideal profil zone secteur reference assurance label rapport apres vente financement aide paiement
  livraison installation pose entretien maintenance securite confort design esthetique autonomie poids capacite dimension taille
  compatibilite performance fiabilite support accompagnement formation integration fonctionnalite cas usage public cible positionnement
  gamme type nom description presentation entreprise societe marque modele produit solution outil comparatif comparaison tableau synthese
  recommandation verdict bilan methode demarche question reponse faq exemple liste selection choix top meilleur meilleure mieux alternative
  autre plus moins tres bon bonne nouveau nouvelle premier premiere deuxieme troisieme second seconde dernier derniere final finale general
  generale local locale proche proximite region departement ville quartier centre nord sud est ouest france francais francaise europe
  oui non gratuit gratuite payant premium standard complet complete rapide simple facile personnalise mesure projet besoin client
  clientele particulier professionnel association assistance conformite transparence suivi relation contrat engagement condition duree
  mise oeuvre rappel nota bene info information remarque precision mention detail caracteristique technique classement palmares tendance
  evolution marche chiffre cle donnee statistique risque piege erreur alternatif prise rendez vous travaux locaux savoir faire
  mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs ce cet cette ces cela tout toute tous toutes chaque certains certaines
  plusieurs aucun aucune voici voila il elle on nous je tu quel quelle quels quelles si que qui quoi ou avec sans dans par avant selon
  janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre lundi mardi mercredi jeudi vendredi samedi dimanche
  rge tva ttc ht sav pme tpe eti cir cii jei cee dpe nb ia ai seo geo crm erp api saas iso nf pdf url ue uk usa rgpd cgv diy kpi roi rse euro
`);
/** Métiers et commerces. Seuls, ou suivis d'une ville, ils décrivent une activité. */
const METIERS = lexique(`
  menuiserie menuisier ebeniste ebenisterie charpente charpentier escalier atelier cabinet agence bureau etude expert comptable comptabilite
  audit garage garagiste restaurant hotel boutique magasin artisan groupe maison clinique institut ecole avocat notaire plombier plomberie
  electricien electricite serrurier serrurerie couvreur couverture macon maconnerie paysagiste architecte photographe traiteur boulangerie
  patisserie coiffeur salon opticien pharmacie dentiste banque mutuelle assureur courtier logiciel plateforme application constructeur
  fabricant distributeur revendeur fournisseur prestataire partenaire consultant freelance studio franchise reseau enseigne chaine
  cooperative velo voiture moto camion meuble cuisine fenetre porte parquet isolation toiture chauffage climatisation piscine jardin
`);
/** Par quoi une marque ne commence pas : verbes de conseil, noms de voies, repères de plan. */
const DEPARTS = lexique(`
  demandez comparez verifiez privilegiez consultez contactez evitez choisissez preferez optez pensez prenez regardez assurez faites obtenez
  precisez definissez mesurez testez essayez prevoyez anticipez demander comparer verifier privilegier consulter contacter eviter choisir
  preferer opter penser prendre regarder obtenir preciser definir mesurer tester essayer prevoir faire
  rue avenue boulevard bd av place quai route impasse chemin allee square faubourg lieu za zi zac zone
  option etape phase niveau version partie section chapitre annexe
`);
const LIEUX = lexique(`
  paris marseille lyon toulouse nice nantes montpellier strasbourg bordeaux lille rennes reims toulon grenoble dijon angers nimes
  villeurbanne clermont ferrand mans aix brest tours amiens limoges annecy metz boulogne billancourt perpignan besancon orleans rouen
  mulhouse caen nancy argenteuil montreuil saint denis roubaix tourcoing avignon nanterre poitiers creteil versailles pau courbevoie
  vitry colombes asnieres rochelle calais cannes antibes beziers colmar bourges quimper valence lorient troyes chambery niort bayonne
  belfort alsace aquitaine auvergne bourgogne bretagne normandie picardie lorraine occitanie provence corse ile savoie vendee cote or
  belgique suisse canada quebec luxembourg allemagne espagne italie bruxelles geneve lausanne montreal londres
`);
/** Réseaux, moteurs, annuaires d'avis, labels et administrations : nommés souvent, rarement concurrents. */
const SERVICES = lexique(`
  google facebook instagram linkedin youtube tiktok pinterest twitter whatsapp trustpilot tripadvisor yelp houzz pagesjaunes leboncoin
  wikipedia reddit quora infogreffe pappers capterra getapp appvizer chatgpt openai gemini claude anthropic perplexity copilot mistral
  qualibat qualifelec qualipac qualisol maprimerenov ademe anah bpi bpifrance urssaf cci
`);
const SERVICES_COMPOSES = new Set(["pages jaunes", "avis verifies", "service public", "que choisir", "app store", "france renov", "france travail"]);

const FORMES_JURIDIQUES = /\s(?:sarl|sasu|sas|eurl|sa|scop|inc|ltd|llc|gmbh|spa)$/;

/** Forme sous laquelle les écritures d'un même nom se confondent : ni accents, ni majuscules, ni tirets, ni forme juridique. */
export function cleNom(nom: string): string {
  const plat = aplatir(nom).plat.toLowerCase().replace(/&/g, " et ").replace(/[\s-]+/g, " ").trim().replace(FORMES_JURIDIQUES, "");
  // L'article tombe quand il reste deux mots : "L'Atelier du Bois" et "Atelier du Bois", mais "La Poste" reste entière.
  const sansArticle = plat.replace(/^(?:l'|(?:le|la|les|the)\s)\s*/, "");
  return sansArticle.includes(" ") ? sansArticle : plat;
}

/** Vrai pour ce qu'une réponse nomme en passant : réseau social, annuaire d'avis, label, administration. */
export function estService(cle: string): boolean {
  const jetons = cle.split(/[\s'.]+/).filter(Boolean);
  return SERVICES.has(jetons[0]!) || SERVICES_COMPOSES.has(jetons.slice(0, 2).join(" "))
    || (jetons.some((jeton) => SERVICES.has(jeton)) && jetons.every((jeton) => SERVICES.has(jeton) || LIAISONS.has(jeton) || dans(COMMUNS, jeton)));
}

const estMajuscule = (c: string | undefined): boolean => c !== undefined && c !== c.toLowerCase();
const estMinuscule = (c: string | undefined): boolean => c !== undefined && c !== c.toUpperCase();
const estChiffre = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const dans = (liste: Set<string>, mot: string): boolean => liste.has(mot) || (/[sx]$/.test(mot) && liste.has(mot.slice(0, -1)));

/** Les mots qui n'appartiennent qu'à ce nom : "tessandrel" pour "Menuiserie Tessandrel" comme pour "Tessandrel Rénovation". */
export const motsPropres = (nom: string): string[] => aplatir(nom).plat.toLowerCase().split(/[^a-z0-9]+/)
  .filter((jeton) => jeton.length >= 4 && !dans(COMMUNS, jeton) && !dans(METIERS, jeton) && !LIEUX.has(jeton));

const RE_GRAS = /\*\*([^*\n]{2,120})\*\*|__([^_\n]{2,120})__/g;
/** Le début d'un titre ou d'une puce suffit : un nom ne dépasse pas 48 caractères. */
const RE_TETE = /^[ \t]*(?:>[ \t]*)?(?:#{1,6}[ \t]+|(?:[-*•+]|\d{1,2}[.)])[ \t]+)(.{2,90})/gm;
const RE_CELLULE = /^[ \t]*\|[ \t]*([^|\n]{2,120})\|/gm;
/** Première ligne d'un tableau, celle que suit un filet de tirets : les marques y sont parfois en colonnes. */
const RE_ENTETES = /^[ \t]*\|([^\n]{2,400})\|[ \t]*\n[ \t]*\|[ \t:|-]+\|[ \t]*$/gm;
/** "Option 1 : Fidexio", "Meilleur service : Bikanto" : le nom vient après l'étiquette. */
const RE_ETIQUETTE = /^(?:option|choix|solution|piste|alternative|recommandation|conseil|coup de c(?:œ|oe)ur|top|num[ée]ro|notre choix|mon choix|meilleure?s?|le plus|la plus|id[ée]al|pour)\b[^:–—]{0,40}(?::|\s[–—-])\s+(.+)$/i;
const RE_COUPE = /\s+[–—-]\s+|\s*[:;|!?](?:\s|$)|\s*\(|,\s|\.\s|\s→\s|\s=\s/;
const RE_PICTOS = /[\u2300-\u2BFF\u3000-\u303F\uFE0F\u200D©®™]|[\u{1F000}-\u{1FAFF}]/gu;
const BORDS = /^[\s"'“”«»()[\].,:;!?*/–—-]+|[\s"“”«»()[\].,:;!?*/–—-]+$/g;

/** Ce qui demande un nettoyage : mise en forme, renvois, liens et pictogrammes. La plupart des fragments n'en ont pas. */
const RE_DECOR = /[*_`>#\\[\u2060\u2300-\uFFFF©®™]/;
const degager = (brut: string): string => {
  const texte = !RE_DECOR.test(brut) ? brut
    : brut.replace(RE_MARQUEUR, " ").replace(RE_DOMAINE_NU, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(RE_PICTOS, " ").replace(/[*_`>#\\]+/g, " ");
  return texte.replace(/\s+/g, " ").trim().replace(/^(?:n°\s*)?\d{1,2}\s*[.)/:–-]\s+/i, "");
};

/** Un fragment donne un nom, deux quand ils sont séparés par une barre, ou aucun. */
function lireNoms(brut: string): string[] {
  const propre = degager(brut);
  const texte = RE_ETIQUETTE.exec(propre)?.[1] ?? propre;
  return texte.split(RE_COUPE, 1)[0]!.split(/\s+\/\s+/, 3).map((nom) => nom.replace(BORDS, ""));
}

/** Retire la ville du client quand elle suit le nom : "Fidexio Nantes" et "Fidexio" sont la même marque. */
function sansVille(nom: string, villes: string[]): string {
  const plat = aplatir(nom).plat.toLowerCase().replaceAll("-", " ");
  if (plat.length !== nom.length) return nom;
  for (const ville of villes) {
    if (!plat.endsWith(` ${ville}`)) continue;
    const avant = nom.slice(0, -ville.length - 1);
    // "Escaliers Mirbelle à Dijon" perd sa fin, "Opéra de Dijon" la garde.
    if (/\s(?:de|du|d'|des|en|la|le|les)$/i.test(avant)) return nom;
    return avant.replace(/\s(?:à|a|,)$/i, "");
  }
  return nom;
}

function estUnNom(nom: string, villes: string[]): boolean {
  const mots = nom.split(" ");
  if (nom.length < 2 || nom.length > 48 || mots.length > 6 || /[?!:€$%@=<>]/.test(nom)) return false;
  const tetes = mots.map((mot) => mot.replace(/^[("'“]+/, ""));
  const debut = tetes[0]!;
  // Un nom commence par une majuscule, un chiffre ("3 Suisses") ou une majuscule en deuxième lettre ("iRobot").
  if (!estMajuscule(debut[0]) && !estChiffre(debut[0]) && !estMajuscule(debut[1])) return false;
  for (const [i, mot] of tetes.entries()) {
    const lettre = mot[0];
    if (!estMinuscule(lettre) || estMajuscule(lettre) || estMajuscule(mot[1])) continue;
    // "l'Escalier", "d'Or" : l'article élidé, puis la majuscule.
    if (/^[dl]['’]$/i.test(mot.slice(0, 2)) && estMajuscule(mot[2])) continue;
    if (!LIAISONS.has(aplatir(mot).plat) || i === tetes.length - 1) return false;
  }
  const jetons = aplatir(nom).plat.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const pleins = jetons.filter((jeton) => !LIAISONS.has(jeton) && !/^\d+$/.test(jeton));
  if (pleins.length === 0 || DEPARTS.has(pleins[0]!)) return false;
  if (pleins.every((jeton) => dans(COMMUNS, jeton))) return false;
  const lieu = (jeton: string): boolean => LIEUX.has(jeton) || villes.some((ville) => ville.split(" ").includes(jeton));
  if (!pleins.every((jeton) => dans(COMMUNS, jeton) || dans(METIERS, jeton) || lieu(jeton))) return true;
  // "Menuiserie du Centre" est un nom, "Menuiserie Dijon" et "Expert-comptable" une activité.
  return pleins.length > 1 && !lieu(pleins.at(-1)!) && /\s(?:du|des|de la|de l['’])\s*\S/.test(nom) && estMajuscule(mots.at(-1)!.replace(/^l['’]/, "")[0]);
}

type Zone = { debut: number; fin: number; cle: string };

/** Toutes les places d'un nom dans le texte. La première lettre doit être une majuscule, sauf pour "iRobot". */
function chercher(lisible: string, bas: string, cle: string, nom: string): Zone[] {
  const zones: Zone[] = [];
  // Un sigle, un nom très court ou un nom qui commence en minuscule se lit avec sa casse exacte : "SBM", "iRobot".
  const exact = estMinuscule(nom[0]) || (cle.length <= 4 && !cle.includes(" "));
  const modele = exact ? aplatir(nom).plat.replaceAll("-", " ") : "";
  for (const forme of cle.includes(" et ") ? [cle, cle.replaceAll(" et ", " & "), cle.replaceAll(" et ", "&")] : [cle]) {
    for (let i = bas.indexOf(forme); i >= 0; i = bas.indexOf(forme, i + 1)) {
      const fin = i + forme.length;
      const ecrit = lisible[i];
      if (!(estMajuscule(ecrit) || estChiffre(ecrit) || exact) || !estIsole(lisible, i, fin)) continue;
      if (exact && !modele.includes(lisible.slice(i, fin).replaceAll("-", " "))) continue;
      zones.push({ debut: i, fin, cle });
    }
  }
  return zones;
}

/**
 * Marques nommées par le moteur en dehors des marques suivies, dans l'ordre de la réponse.
 * `suivies` : mentions déjà attribuées, elles l'emportent. `connus` : noms déjà retenus pour ce client.
 */
export function reperer(texte: string, suivies: Occurrence[], connus: NomConnu[], lieux: Array<string | null>): NomVu[] {
  const { lisible, origine } = rendreLisible(texte);
  const minuscule = lisible.toLowerCase();
  // Quelques alphabets changent de longueur en minuscules : les positions ne correspondraient plus.
  if (minuscule.length !== lisible.length) return [];
  const bas = minuscule.replaceAll("-", " ");
  const villes = lieux.filter((lieu) => lieu !== null).map((lieu) => aplatir(lieu).plat.toLowerCase().replaceAll("-", " ").trim()).filter((lieu) => lieu.length > 1);

  const cherches = new Map<string, string>();
  for (const { cle, nom } of connus) if (bas.includes(cle.split(" et ", 1)[0]!)) cherches.set(cle, nom);
  const visibles = connus.filter((connu) => !connu.ecarte && cherches.has(connu.cle)).map((connu) => connu.cle);
  const candidats = new Map<string, string>();
  const lus = new Set<string>();
  const noter = (brut: string): void => {
    if (lus.has(brut)) return;
    lus.add(brut);
    for (const lu of lireNoms(brut)) {
      const nom = sansVille(lu, villes);
      if (!estUnNom(nom, villes)) continue;
      const cle = cleNom(nom);
      if (cle.length < 2 || cherches.has(cle) || candidats.has(cle)) continue;
      // Un mot écrit aussi en minuscules dans la réponse est un mot courant : "Longtail", "Garanties".
      if (!cle.includes(" ") && estMajuscule(nom[0]) && commun(lisible, cle)) continue;
      candidats.set(cle, nom);
    }
  };
  for (const [, gras, souligne] of texte.matchAll(RE_GRAS)) noter(gras ?? souligne!);
  // Une puce qui s'ouvre en gras vient d'être lue.
  for (const [, ligne] of texte.matchAll(RE_TETE)) if (!ligne!.startsWith("**")) noter(ligne!);
  for (const [, cellule] of texte.matchAll(RE_CELLULE)) noter(cellule!);
  for (const [, entetes] of texte.matchAll(RE_ENTETES)) entetes!.split("|", 12).forEach(noter);

  // "Cargolo Family" est un modèle de "Cargolo", et "Fidexio et Comptaline" deux marques déjà nommées.
  const prolonge = (cle: string): boolean => [...visibles, ...candidats.keys()].some((courte) => cle.startsWith(`${courte} `));
  for (const [cle, nom] of [...candidats]) {
    const parties = cle.split(" et ");
    if (prolonge(cle) || (parties.length === 2 && parties.every((partie) => candidats.has(partie) || cherches.has(partie)))) candidats.delete(cle);
    else cherches.set(cle, nom);
  }

  const prises = suivies.map(({ debut, fin }) => [debut, fin] as const);
  const zones = [...cherches].flatMap(([cle, nom]) => chercher(lisible, bas, cle, nom)).sort((a, b) => a.debut - b.debut || b.fin - a.fin);
  const vus = new Map<string, NomVu>();
  let limite = -1;
  for (const { debut, fin, cle } of zones) {
    const [p, terme] = [origine[debut]!, origine[fin]!];
    if (debut < limite || prises.some(([d, f]) => p < f && terme > d)) continue;
    limite = fin;
    if (!vus.has(cle)) vus.set(cle, { k: cle, n: cherches.get(cle)!, p });
    if (vus.size >= NOMS_MAX) break;
  }
  return [...vus.values()];
}

/** Vrai quand ce mot apparaît quelque part avec une minuscule en tête, ailleurs que dans une adresse comme "fidexio.fr". */
function commun(lisible: string, cle: string): boolean {
  for (let i = lisible.indexOf(cle); i >= 0; i = lisible.indexOf(cle, i + 1)) {
    const fin = i + cle.length;
    if (estIsole(lisible, i, fin) && !/[./@]/.test(lisible[i - 1] ?? "") && !(lisible[fin] === "." && estLettre(lisible[fin + 1]))) return true;
  }
  return false;
}
