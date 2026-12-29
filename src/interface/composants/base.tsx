import type { ComponentChildren, TargetedInputEvent } from "preact";
import { createContext } from "preact";
import { useContext, useEffect, useId, useRef, useState } from "preact/hooks";
import { LONGUEUR_MAX, LONGUEUR_MIN } from "../../commun/mot-de-passe.ts";
import type { ErreurApi, Ressource } from "../api.ts";
import { Icone, type NomIcone } from "./icones.tsx";

export function useTitre(titre: string): void {
  useEffect(() => { document.title = `${titre} | Untold`; }, [titre]);
}

type PropsBouton = {
  children: ComponentChildren; onClick?: () => void; type?: "button" | "submit";
  /** Un bouton plein par écran. "lien" : un geste au fil d'une liste ou d'un texte. */
  variante?: "principal" | "secondaire" | "lien" | "danger"; enCours?: boolean; disabled?: boolean; nom?: string;
};
export const Bouton = ({ children, onClick, type = "button", variante = "secondaire", enCours = false, disabled = false, nom }: PropsBouton) => (
  <button type={type} class={variante === "lien" ? "lien" : `bouton ${variante}`} onClick={onClick} disabled={disabled || enCours} aria-busy={enCours} aria-label={nom}>
    {enCours && <span class="attente" aria-hidden="true" />}{children}
  </button>
);

/** Réservé aux gestes qu'un signe dit sans texte : ouvrir le menu, fermer, montrer un mot de passe. */
export const BoutonIcone = ({ nom, icone, onClick, deplie }: { nom: string; icone: NomIcone; onClick: () => void; deplie?: boolean }) => (
  <button type="button" class="bouton-icone" aria-label={nom} title={nom} aria-expanded={deplie} onClick={onClick}><Icone nom={icone} /></button>
);

type PropsChamp = {
  libelle: string; valeur: string; onChange: (valeur: string) => void; aide?: ComponentChildren; lignes?: number; requis?: boolean;
  type?: "text" | "number" | "email" | "date"; min?: number; max?: number; pas?: number; suffixe?: string; autocomplete?: string; largeur?: "court" | "moyen"; maxLength?: number; inactif?: boolean;
};
export function Champ({ libelle, valeur, onChange, aide, lignes, requis, inactif, suffixe, largeur, pas, autocomplete = "off", type = "text", ...reste }: PropsChamp) {
  const id = useId();
  const commun = {
    id, value: valeur, required: requis, disabled: inactif, "aria-describedby": aide ? `${id}-aide` : undefined, autocomplete, spellcheck: Boolean(lignes),
    onInput: (e: TargetedInputEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.currentTarget.value), ...reste,
  };
  return (
    <div class={`champ ${largeur ?? ""}`}>
      <label for={id}>{libelle}</label>
      {lignes ? <textarea rows={lignes} {...commun} /> : (
        <span class={suffixe ? "avec-suffixe" : undefined}>
          {type === "number" ? <input type="number" step={pas} inputmode="decimal" {...commun} /> : type === "email" ? <input type="email" {...commun} /> : type === "date" ? <input type="date" {...commun} /> : <input type="text" {...commun} />}
          {suffixe && <span class="suffixe">{suffixe}</span>}
        </span>
      )}
      {aide && <p class="aide" id={`${id}-aide`}>{aide}</p>}
    </div>
  );
}

/** Champ d'un mot de passe, que l'on peut relire avant d'envoyer. */
export function ChampMotDePasse({ libelle = "Mot de passe", valeur, onChange, nouveau = false, inactif = false }: {
  libelle?: string; valeur: string; onChange: (valeur: string) => void; nouveau?: boolean; inactif?: boolean;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const commun = {
    id, value: valeur, required: true, disabled: inactif, maxLength: LONGUEUR_MAX, ...(nouveau && { minLength: LONGUEUR_MIN, "aria-describedby": `${id}-aide` }),
    autocomplete: nouveau ? "new-password" : "current-password", autocapitalize: "off", spellcheck: false,
    onInput: (e: TargetedInputEvent<HTMLInputElement>) => onChange(e.currentTarget.value),
  } as const;
  return (
    <div class="champ">
      <label for={id}>{libelle}</label>
      <span class="avec-bouton">
        {visible ? <input type="text" {...commun} /> : <input type="password" {...commun} />}
        <BoutonIcone nom={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"} icone={visible ? "oeilBarre" : "oeil"} onClick={() => setVisible(!visible)} />
      </span>
      {nouveau && <p class="aide" id={`${id}-aide`}>Douze caractères au moins. Quatre ou cinq mots sans rapport entre eux font l'affaire.</p>}
    </div>
  );
}

export function Selection<T extends string>({ libelle, valeur, onChange, options, aide, discret, largeur }: {
  libelle: string; valeur: T; onChange: (valeur: T) => void; options: ReadonlyArray<readonly [T, string]>; aide?: ComponentChildren; discret?: boolean; largeur?: "court" | "moyen";
}) {
  const id = useId();
  return (
    <div class={`champ ${largeur ?? ""} ${discret ? "en-ligne" : ""}`}>
      <label for={id} class={discret ? "invisible" : undefined}>{libelle}</label>
      <span class="selection">
        <select id={id} value={valeur} onChange={(e) => onChange(e.currentTarget.value as T)} aria-describedby={aide ? `${id}-aide` : undefined}>
          {options.map(([v, nom]) => <option value={v} key={v}>{nom}</option>)}
        </select>
        <Icone nom="chevron" />
      </span>
      {aide && <p class="aide" id={`${id}-aide`}>{aide}</p>}
    </div>
  );
}

export function Case({ libelle, cochee, onChange, aide }: { libelle: ComponentChildren; cochee: boolean; onChange: (v: boolean) => void; aide?: ComponentChildren }) {
  const id = useId();
  return (
    <div class="case">
      <input id={id} type="checkbox" checked={cochee} onChange={(e) => onChange(e.currentTarget.checked)} aria-describedby={aide ? `${id}-aide` : undefined} />
      <label for={id}>{libelle}</label>
      {aide && <p class="aide" id={`${id}-aide`}>{aide}</p>}
    </div>
  );
}

export const Avis = ({ type = "info", children }: { type?: "info" | "attention" | "erreur"; children: ComponentChildren }) => (
  <div class={`avis ${type}`} role={type === "erreur" ? "alert" : undefined}>
    {type !== "info" && <Icone nom="alerte" />}
    <div>{children}</div>
  </div>
);

export const Formulaire = ({ onEnvoi, children, class: classe }: { onEnvoi: () => void; children: ComponentChildren; class?: string }) => (
  <form class={classe} noValidate onSubmit={(e) => {
    e.preventDefault();
    // Les messages d'erreur du navigateur suffisent pour un champ vide, le serveur vérifie tout le reste.
    // Un champ fautif caché dans un volet replié ne pourrait pas afficher le sien.
    for (const champ of e.currentTarget.querySelectorAll("details:not([open]) :invalid")) champ.closest("details")!.open = true;
    if (e.currentTarget.reportValidity()) onEnvoi();
  }}>{children}</form>
);

export const Squelette = ({ lignes = 5 }: { lignes?: number }) => (
  <div class="squelette" role="status" aria-label="Chargement">{Array.from({ length: lignes }, (_, i) => <span key={i} />)}</div>
);

export const Panne = ({ erreur, reessayer }: { erreur: ErreurApi; reessayer: () => void }) => (
  <div class="vide" role="alert">
    <p>{erreur.message}</p>
    {erreur.statut !== 404 && <Bouton onClick={reessayer}>Réessayer</Bouton>}
  </div>
);

/** Chargement, panne ou contenu : aucune page ne peut oublier un de ces états. */
export function Attendre<T>({ ressource, lignes, children }: { ressource: Ressource<T>; lignes?: number; children: (donnees: T) => ComponentChildren }) {
  const { donnees, erreur, enCours, recharger } = ressource;
  if (erreur && donnees === null) return <Panne erreur={erreur} reessayer={() => void recharger()} />;
  if (donnees === null) return <Squelette {...(lignes !== undefined && { lignes })} />;
  return (
    <>
      {erreur && <Avis type="attention">Mise à jour impossible, l'écran montre la dernière lecture. <button type="button" class="lien" onClick={() => void recharger()}>Réessayer</button></Avis>}
      <div class={enCours ? "contenu relecture" : "contenu"} aria-busy={enCours}>{children(donnees)}</div>
    </>
  );
}

export function Dialogue({ titre, onFermer, children }: { titre: ComponentChildren; onFermer: () => void; children: ComponentChildren }) {
  const boite = useRef<HTMLDialogElement>(null);
  const ouverte = useRef(0);
  const id = useId();
  useEffect(() => {
    const element = boite.current!;
    // En se fermant, la fenêtre rend le clavier à ce qui l'a ouverte.
    const avant = document.activeElement;
    element.showModal();
    ouverte.current = performance.now();
    return () => {
      element.close();
      if (avant instanceof HTMLElement && avant.isConnected) avant.focus({ preventScroll: true });
    };
  }, []);
  // Le second clic d'un double clic tombe sur le fond : il ne doit pas refermer ce que le premier vient d'ouvrir.
  const surLeFond = (e: MouseEvent): void => { if (e.target === boite.current && performance.now() - ouverte.current > 400) onFermer(); };
  return (
    <dialog ref={boite} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onFermer(); }} onClick={surLeFond}>
      <div class="dialogue">
        <header><h2 id={id}>{titre}</h2><BoutonIcone nom="Fermer" icone="fermer" onClick={onFermer} /></header>
        {children}
      </div>
    </dialog>
  );
}

/** Demande confirmation avant une action que l'on ne peut pas défaire. */
export function Confirmer({ titre, action, onOui, onFermer, enCours, erreur, children }: {
  titre: string; action: string; onOui: () => void; onFermer: () => void; enCours: boolean; erreur: string | null; children: ComponentChildren;
}) {
  return (
    <Dialogue titre={titre} onFermer={onFermer}>
      {children}
      {erreur && <Avis type="erreur">{erreur}</Avis>}
      <div class="actions">
        <Bouton variante="danger" onClick={onOui} enCours={enCours}>{action}</Bouton>
        <Bouton variante="lien" onClick={onFermer}>Annuler</Bouton>
      </div>
    </Dialogue>
  );
}

const Annonces = createContext<(texte: string) => void>(() => {});
export const useAnnonce = (): ((texte: string) => void) => useContext(Annonces);

/** Message bref en bas de l'écran, lu aussi par les lecteurs d'écran. */
export function FournisseurAnnonces({ children }: { children: ComponentChildren }) {
  const [annonce, setAnnonce] = useState<{ texte: string; n: number } | null>(null);
  useEffect(() => {
    if (!annonce) return;
    const minuterie = setTimeout(() => setAnnonce(null), 5000);
    return () => clearTimeout(minuterie);
  }, [annonce]);
  return (
    <Annonces.Provider value={(texte) => setAnnonce((a) => ({ texte, n: (a?.n ?? 0) + 1 }))}>
      {children}
      <div class="annonces" role="status">{annonce && <p key={annonce.n}>{annonce.texte}</p>}</div>
    </Annonces.Provider>
  );
}

export function BoutonCopier({ texte, children }: { texte: string; children: ComponentChildren }) {
  const annoncer = useAnnonce();
  return (
    <Bouton onClick={() => {
      navigator.clipboard.writeText(texte).then(() => annoncer("Copié"), () => annoncer("Copie impossible. Sélectionnez le texte à la main."));
    }}>{children}</Bouton>
  );
}
