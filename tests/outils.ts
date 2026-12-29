// Banc d'essai : le vrai Worker et une vraie base D1 locale, avec de faux moteurs au bout du réseau.

import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare, Response as ReponseMf } from "miniflare";
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RACINE = fileURLToPath(new URL("..", import.meta.url));
/** L'API et l'interface sont servies à deux adresses, comme en ligne. */
export const API = "https://api.untold.test";
export const PAGE = "https://untold.test/suivi/";
export const ORIGINE = new URL(PAGE).origin;
export const CODE = "code-d-installation-de-test-assez-long";

const b64 = (octets: Uint8Array | string): string => Buffer.from(octets).toString("base64url");
export const sha1 = (texte: string): string => createHash("sha1").update(texte).digest("hex").toUpperCase();
export const FUITE = "correct horse battery staple";

let paquet: Promise<string> | undefined;
export const assembler = (): Promise<string> => (paquet ??= build({
  entryPoints: [`${RACINE}src/serveur/index.ts`], bundle: true, format: "esm", target: "es2024", write: false,
  external: ["cloudflare:*"], conditions: ["workerd", "worker", "import"], logLevel: "silent",
}).then((r) => r.outputFiles[0]!.text));

/** Découpe le fichier de migration en instructions, déclencheurs compris. */
export function instructions(sql: string): string[] {
  const sorties: string[] = [];
  let courant = "";
  let bloc = false;
  for (const ligne of sql.split("\n")) {
    if (ligne.trim().startsWith("--") || !ligne.trim()) continue;
    courant += `${ligne}\n`;
    if (/^BEGIN\b/i.test(ligne.trim())) bloc = true;
    if (bloc ? /^END;/i.test(ligne.trim()) : ligne.trim().endsWith(";")) {
      sorties.push(courant.trim());
      courant = "";
      bloc = false;
    }
  }
  return sorties;
}

export type Appel = { hote: string; chemin: string; entetes: Headers; corps: Record<string, unknown> };
type Rendu = { statut?: number; entetes?: Record<string, string> } & ({ json: unknown } | { texte: string });
export type FauxMoteur = (appel: Appel) => Rendu | Promise<Rendu>;

export type Banc = {
  /** Adresse de l'interface que ce Worker accepte. */
  page: string;
  mf: Miniflare;
  db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
  appels: Appel[];
  repondreAvec: (moteur: FauxMoteur) => void;
  passer: (quand?: number) => Promise<void>;
  fermer: () => Promise<void>;
};

export async function demarrer(options: { limites?: number; variables?: Record<string, string>; chemin?: string; port?: number; commeEnLigne?: boolean; sentiment?: boolean } = {}): Promise<Banc> {
  const appels: Appel[] = [];
  let moteur: FauxMoteur = () => ({ statut: 500, json: {} });
  const limite = options.limites ?? 100_000;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: await assembler(), compatibilityDate: "2026-12-01",
    d1Databases: { DB: "untold-test" },
    ratelimits: {
      LIMITE_SENSIBLE: { namespace_id: "1", simple: { limit: limite, period: 60 } },
      LIMITE_GENERALE: { namespace_id: "2", simple: { limit: limite * 10, period: 60 } },
    },
    stripCfConnectingIp: false,
    bindings: {
      INTERFACE: PAGE,
      SECRET_APPLICATION: "secret-de-test-assez-long-pour-passer-la-verification",
      CODE_INSTALLATION: CODE,
      OPENAI_API_KEY: "sk-test-openai-0123456789", GEMINI_API_KEY: "AIzaTestGemini0123456789", ANTHROPIC_API_KEY: "sk-ant-test-0123456789",
      GOOGLE_CLIENT_ID: "client-test.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret-google-test-0123456789",
      ...options.variables,
    },
    outboundService: async (requete: { url: string; method: string; headers: unknown; text: () => Promise<string> }) => {
      const url = new URL(requete.url);
      const texte = requete.method === "POST" ? await requete.text() : "";
      const appel: Appel = { hote: url.hostname, chemin: url.pathname, entetes: new Headers(requete.headers as HeadersInit), corps: !texte ? {} : /urlencoded/.test(new Headers(requete.headers as HeadersInit).get("content-type") ?? "") ? Object.fromEntries(new URLSearchParams(texte)) : JSON.parse(texte) };
      appels.push(appel);
      // Fuites de mots de passe : une seule est connue, celle de FUITE.
      if (url.hostname === "api.pwnedpasswords.com") return new ReponseMf(`${"0".repeat(35)}:4\r\n${sha1(FUITE).slice(5)}:9000`);
      const rendu = await moteur(appel);
      return new ReponseMf("texte" in rendu ? rendu.texte : JSON.stringify(rendu.json), { status: rendu.statut ?? 200, headers: { ...("json" in rendu && { "content-type": "application/json" }), ...rendu.entetes } });
    },
  } as unknown as Parameters<typeof convertV4MiniflareOptions>[0]));
  await mf.ready;
  const db = await mf.getD1Database("DB");
  for (const nom of readdirSync(`${RACINE}migrations`).sort()) {
    await db.batch(instructions(readFileSync(`${RACINE}migrations/${nom}`, "utf8")).map((sql) => db.prepare(sql)));
  }
  // Les essais posent trois fois chaque question, et classent leurs questions eux-mêmes : la plupart comptent les appels un par un.
  if (!options.commeEnLigne) {
    await db.prepare("CREATE TRIGGER essais AFTER INSERT ON clients BEGIN UPDATE clients SET repetitions = 3, a_classer = 0 WHERE id = NEW.id; END").run();
    await db.prepare("CREATE TRIGGER essais_classement AFTER UPDATE OF a_classer ON clients WHEN NEW.a_classer = 1 BEGIN UPDATE clients SET a_classer = 0 WHERE id = NEW.id; END").run();
  }
  // La lecture du ton part d'elle-même après chaque relevé : seuls ses propres essais la laissent faire.
  if (!options.sentiment) await db.prepare("INSERT INTO reglages (cle, valeur) VALUES ('sentiment_pause', '9000000000000')").run();
  return {
    page: options.variables?.INTERFACE || PAGE, mf, db, appels,
    repondreAvec: (m) => { moteur = m; },
    async passer(quand = Date.now()) {
      const worker = await mf.getWorker();
      await worker.scheduled({ cron: "* * * * *", scheduledTime: new Date(quand) });
    },
    fermer: () => mf.dispose(),
  };
}

// Authentificateur logiciel : il fabrique de vraies clés P-256 et de vraies signatures WebAuthn.

const tete = (type: number, n: number): Buffer =>
  n < 24 ? Buffer.from([(type << 5) | n]) : n < 256 ? Buffer.from([(type << 5) | 24, n]) : Buffer.from([(type << 5) | 25, n >> 8, n & 255]);
const cborOctets = (o: Uint8Array): Buffer => Buffer.concat([tete(2, o.length), o]);
const cborTexte = (t: string): Buffer => Buffer.concat([tete(3, Buffer.byteLength(t)), Buffer.from(t)]);
const cborEntier = (n: number): Buffer => (n >= 0 ? tete(0, n) : tete(1, -1 - n));
const cborTable = (paires: Array<[Buffer, Buffer]>): Buffer => Buffer.concat([tete(5, paires.length), ...paires.flat()]);

export class CleLogicielle {
  readonly id = randomBytes(32);
  private readonly privee: KeyObject;
  private readonly cose: Buffer;
  compteur = 0;
  utilisateur = "";
  origine: string;
  private readonly domaine: string;
  verifieLaPersonne = true;
  constructor(page = PAGE) {
    this.origine = new URL(page).origin;
    this.domaine = new URL(page).hostname;
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privee = privateKey;
    const { x, y } = publicKey.export({ format: "jwk" });
    this.cose = cborTable([
      [cborEntier(1), cborEntier(2)], [cborEntier(3), cborEntier(-7)], [cborEntier(-1), cborEntier(1)],
      [cborEntier(-2), cborOctets(Buffer.from(x!, "base64url"))], [cborEntier(-3), cborOctets(Buffer.from(y!, "base64url"))],
    ]);
  }
  private donnees(inscription: boolean): Buffer {
    const compteur = Buffer.alloc(4);
    compteur.writeUInt32BE(this.compteur);
    const drapeaux = 0x01 | (this.verifieLaPersonne ? 0x04 : 0) | (inscription ? 0x40 : 0);
    const base = Buffer.concat([createHash("sha256").update(this.domaine).digest(), Buffer.from([drapeaux]), compteur]);
    if (!inscription) return base;
    return Buffer.concat([base, Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cose]);
  }
  private client(type: string, defi: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge: defi, origin: this.origine, crossOrigin: false }));
  }
  inscrire(options: { challenge: string; user: { id: string } }): Record<string, unknown> {
    this.utilisateur = options.user.id;
    const attestation = cborTable([[cborTexte("fmt"), cborTexte("none")], [cborTexte("attStmt"), cborTable([])], [cborTexte("authData"), cborOctets(this.donnees(true))]]);
    return {
      id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
      response: { clientDataJSON: b64(this.client("webauthn.create", options.challenge)), attestationObject: b64(attestation), transports: ["internal"] },
    };
  }
  signer(options: { challenge: string }): Record<string, unknown> {
    this.compteur += 1;
    const donnees = this.donnees(false);
    const client = this.client("webauthn.get", options.challenge);
    const signature = sign("sha256", Buffer.concat([donnees, createHash("sha256").update(client).digest()]), this.privee);
    return {
      id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
      response: { clientDataJSON: b64(client), authenticatorData: b64(donnees), signature: b64(signature), userHandle: this.utilisateur },
    };
  }
}

type Recu = { statut: number; corps: any; entetes: Headers }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Le vrai calcul prend une demi-seconde, et le serveur n'en voit que le résultat : une empreinte simple suffit ici. */
export const calculer = (motDePasse: string, sel: string): string => createHash("sha256").update(`${sel}${motDePasse}`).digest("base64url");
let numero = 0;

/** Navigateur minimal : il garde sa clé, signe chaque requête et retient le jeton de session reçu. */
export class Visiteur {
  readonly banc: Banc;
  readonly cle = generateKeyPairSync("ec", { namedCurve: "P-256" });
  jeton: string | null = null;
  adresse = "203.0.113.7";
  email = "";
  motDePasse = "quatre mots tirés au hasard";
  private readonly origine: string;
  constructor(banc: Banc) {
    this.banc = banc;
    this.origine = URL.canParse(banc.page) ? new URL(banc.page).origin : ORIGINE;
  }
  /** Preuve DPoP. `change` remplace des champs, pour les essais de fraude. */
  preuve(methode: string, chemin: string, change: Record<string, unknown> = {}, cle = this.cle): string {
    const { x, y } = cle.publicKey.export({ format: "jwk" });
    const partie = (v: unknown): string => b64(JSON.stringify(v));
    const corps = `${partie({ typ: "dpop+jwt", alg: "ES256", jwk: { kty: "EC", crv: "P-256", x, y } })}.${partie({
      jti: randomBytes(16).toString("base64url"), htm: methode, htu: `${API}${chemin.split("?")[0]}`, iat: Math.floor(Date.now() / 1000),
      ...(this.jeton && { ath: createHash("sha256").update(this.jeton).digest("base64url") }), ...change,
    })}`;
    return `${corps}.${sign("sha256", Buffer.from(corps), { key: cle.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  }
  async envoyer(methode: string, chemin: string, corps?: unknown, entetes: Record<string, string> = {}): Promise<Recu> {
    const reponse = await this.banc.mf.dispatchFetch(`${API}${chemin}`, {
      method: methode,
      headers: {
        origin: this.origine, "sec-fetch-site": "same-site", "cf-connecting-ip": this.adresse, dpop: this.preuve(methode, chemin),
        ...(this.jeton && { authorization: `DPoP ${this.jeton}` }), ...(methode !== "GET" && { "content-type": "application/json" }), ...entetes,
      },
      ...(methode !== "GET" && { body: JSON.stringify(corps ?? {}) }),
    } as never);
    const texte = await reponse.text();
    const lu = texte ? JSON.parse(texte) : null;
    if (typeof lu?.session === "string") this.jeton = lu.session;
    return { statut: reponse.status, corps: lu, entetes: reponse.headers as unknown as Headers };
  }
  lire = (chemin: string): Promise<Recu> => this.envoyer("GET", chemin);
  poster = (chemin: string, corps?: unknown): Promise<Recu> => this.envoyer("POST", chemin, corps);

  /** Adresse et mot de passe d'un compte à créer. */
  private choisir(nom: string, email = `${nom.normalize("NFD").replace(/[^A-Za-z]/g, "").toLowerCase()}-${++numero}@untold.test`): { email: string; sel: string; preuve: string } {
    const sel = randomBytes(16).toString("base64url");
    this.email = email;
    return { email: this.email, sel, preuve: calculer(this.motDePasse, sel) };
  }
  async installer(cle?: CleLogicielle, nom = "Marie", email?: string): Promise<Recu> {
    const recu = await this.poster("/api/installation", { code: CODE, nom, ...this.choisir(nom, email) });
    if (cle && recu.statut === 200) await this.ajouterCle(cle);
    return recu;
  }
  /** Lien d'invitation. Un compte client se rattache au projet du site donné. */
  async inviter(nom: string, role: string, site: string | null = null): Promise<string> {
    const projetId = site && (await this.lire(`/api/clients/${site}`)).corps.projet.id;
    return (await this.poster("/api/equipe/invitations", { nom, role, projetId })).corps.jeton;
  }

  async rejoindre(jeton: string, cle?: CleLogicielle, email?: string): Promise<Recu> {
    const lue = await this.poster("/api/invitation", { jeton });
    if (lue.statut !== 200) return lue;
    const recu = await this.poster("/api/invitation/accepter", { jeton, ...this.choisir(lue.corps.nom, email) });
    if (cle && recu.statut === 200) await this.ajouterCle(cle);
    return recu;
  }
  async ajouterCle(cle: CleLogicielle, appareil = "Banc d'essai"): Promise<Recu> {
    const { statut, corps, entetes } = await this.poster("/api/compte/cles/options");
    if (statut !== 200) return { statut, corps, entetes };
    return this.poster("/api/compte/cles/verifier", { appareil, defi: corps.defi, reponse: cle.inscrire(corps.options) });
  }
  async connecter(cle: CleLogicielle): Promise<Recu> {
    const options = await this.poster("/api/connexion/options");
    if (options.statut !== 200) return options;
    return this.poster("/api/connexion/verifier", { defi: options.corps.defi, reponse: cle.signer(options.corps.options) });
  }
  async connecterAvec(email: string, motDePasse: string): Promise<Recu> {
    const { statut, corps, entetes } = await this.poster("/api/connexion/sel", { email });
    if (statut !== 200) return { statut, corps, entetes };
    return this.poster("/api/connexion/mot-de-passe", { email, preuve: calculer(motDePasse, corps.sel) });
  }
}

// Réponses types des trois fournisseurs, d'après leur documentation

export const reponseOpenai = (texte: string, liens: Array<{ url: string; title: string }> = [], requetes = ["menuisier escalier dijon"]): unknown => {
  let complet = texte;
  const annotations = liens.map(({ url, title }) => {
    const debut = [...complet].length + 1;
    const passage = `([${new URL(url).hostname.replace(/^www\./, "")}](${url}?utm_source=openai))`;
    complet += ` ${passage}`;
    return { type: "url_citation", start_index: debut, end_index: debut + passage.length, url: `${url}?utm_source=openai`, title };
  });
  return {
    id: "resp_1", object: "response", status: "completed", model: "chat-latest",
    output: [
      { type: "web_search_call", id: "ws_1", status: "completed", action: { type: "search", queries: requetes, sources: [{ type: "url", url: "https://annuaire.example/dijon" }, ...liens.map(({ url }) => ({ type: "url", url }))] } },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: complet, annotations }] },
    ],
    usage: { input_tokens: 9000, output_tokens: 600 },
  };
};

export const reponseClaude = (texte: string, liens: Array<{ url: string; title: string }> = []): unknown => ({
  id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-6", stop_reason: "end_turn",
  content: [
    { type: "text", text: "Je vais chercher des menuisiers à Dijon." },
    { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "menuisier escalier Dijon avis" } },
    { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [
      ...liens.map(({ url, title }) => ({ type: "web_search_result", url, title, encrypted_content: "x".repeat(400), page_age: null })),
      { type: "web_search_result", url: "https://annuaire.example/dijon", title: "Annuaire", encrypted_content: "y".repeat(400), page_age: null },
    ] },
    { type: "text", text: texte, ...(liens.length > 0 && { citations: liens.map(({ url, title }) => ({ type: "web_search_result_location", url, title, encrypted_index: "z", cited_text: "..." })) }) },
  ],
  usage: { input_tokens: 14000, output_tokens: 700, server_tool_use: { web_search_requests: 1 } },
});

export const reponseGemini = (texte: string): unknown => ({
  candidates: [{ content: { role: "model", parts: [{ text: "réflexion interne", thought: true }, { text: texte }] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 500, thoughtsTokenCount: 300 }, modelVersion: "gemini-3.8-flash",
});

export const trois = (texte: string, liens: Array<{ url: string; title: string }> = []): FauxMoteur => ({ hote }) => ({
  json: hote === "api.openai.com" ? reponseOpenai(texte, liens) : hote === "api.anthropic.com" ? reponseClaude(texte, liens) : reponseGemini(texte),
});
