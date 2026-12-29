// En-têtes posés sur chaque réponse de l'API. L'interface est servie ailleurs : sa politique de
// contenu est écrite dans sa page, par scripts/construire.mjs.

export const ENTETES_API: Record<string, string> = {
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "x-robots-tag": "noindex, nofollow",
};

export function enJson(donnees: unknown, statut = 200): Response {
  return new Response(typeof donnees === "string" ? donnees : JSON.stringify(donnees), {
    status: statut, headers: { "content-type": "application/json; charset=utf-8", ...ENTETES_API },
  });
}

/** Une seule origine peut lire les réponses : celle de l'interface. Aucun cookie n'est accepté ni posé. */
export function ouvrirA(origine: string, reponse: Response): Response {
  reponse.headers.set("access-control-allow-origin", origine);
  reponse.headers.append("vary", "Origin");
  return reponse;
}

/** Réponse à la question que le navigateur pose avant une requête vers un autre site. */
export const preliminaire = (origine: string): Response => ouvrirA(origine, new Response(null, {
  status: 204,
  headers: {
    ...ENTETES_API, "access-control-allow-methods": "GET, POST, PATCH, DELETE",
    "access-control-allow-headers": "authorization, content-type, dpop", "access-control-max-age": "7200",
  },
}));
