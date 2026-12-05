import { createPublicKey, verify as verifySignature } from 'node:crypto';

const KEY_TTL_MS = 60 * 60 * 1000;
const REFETCH_GAP_MS = 60 * 1000;
const CLOCK_SKEW_S = 60;

/**
 * Anmeldung über Cloudflare Access (Zero Trust): Cloudflare meldet den Nutzer
 * an (z. B. mit Google Workspace) und schickt bei jeder Anfrage ein signiertes
 * Token im Header `Cf-Access-Jwt-Assertion` mit. Hier wird dieses Token gegen
 * die öffentlichen Schlüssel des Teams geprüft – ohne gültiges Token kommt
 * niemand hinein, auch wenn die Adresse versehentlich ohne Access-Regel
 * veröffentlicht wird.
 */
export function createAccessVerifier({ teamDomain, aud = '', emails = [], fetchKeys } = {}) {
  const team = String(teamDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(team)) {
    throw new Error('ACCESS_TEAM_DOMAIN ist ungültig (erwartet z. B. mein-team.cloudflareaccess.com).');
  }
  const issuer = `https://${team}`;
  const allowed = new Set(emails.map((e) => String(e).trim().toLowerCase()).filter(Boolean));
  const loadKeys =
    fetchKeys ||
    (async () => {
      const res = await fetch(`${issuer}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Cloudflare-Schlüssel nicht abrufbar (HTTP ${res.status})`);
      return (await res.json()).keys || [];
    });

  let keys = new Map(); // kid -> KeyObject
  let fetchedAt = 0;
  let pending = null;
  const seen = new Map(); // token -> { exp, identity }

  async function refreshKeys() {
    pending ||= (async () => {
      try {
        const next = new Map();
        for (const jwk of await loadKeys()) {
          if (jwk?.kid && jwk.kty === 'RSA') next.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
        }
        if (next.size) keys = next;
      } finally {
        fetchedAt = Date.now();
        pending = null;
      }
    })();
    return pending;
  }

  async function keyFor(kid) {
    const age = Date.now() - fetchedAt;
    if (!keys.size || age > KEY_TTL_MS || (!keys.has(kid) && age > REFETCH_GAP_MS)) {
      await refreshKeys().catch((err) => console.error('Cloudflare Access:', err.message));
    }
    return keys.get(kid) || null;
  }

  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

  /** Returns `{ email }` for a valid token, otherwise null. */
  async function identify(req) {
    const token = req.headers['cf-access-jwt-assertion'];
    if (typeof token !== 'string' || token.length > 8192) return null;
    const now = Math.floor(Date.now() / 1000);
    const cached = seen.get(token);
    if (cached) {
      if (cached.exp > now) return cached.identity;
      seen.delete(token);
    }
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    let header, claims;
    try {
      header = decode(parts[0]);
      claims = decode(parts[1]);
    } catch {
      return null;
    }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const key = await keyFor(header.kid);
    if (!key) return null;
    const valid = verifySignature(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      key,
      Buffer.from(parts[2], 'base64url'),
    );
    if (!valid) return null;
    if (claims.iss !== issuer) return null;
    if (typeof claims.exp !== 'number' || claims.exp <= now) return null;
    if (typeof claims.nbf === 'number' && claims.nbf > now + CLOCK_SKEW_S) return null;
    if (aud && ![].concat(claims.aud || []).includes(aud)) return null;
    const email = typeof claims.email === 'string' ? claims.email.toLowerCase() : '';
    if (allowed.size && !allowed.has(email)) return null;

    const identity = { email };
    if (seen.size > 200) seen.clear();
    seen.set(token, { exp: claims.exp, identity });
    return identity;
  }

  return { identify, teamDomain: team };
}
