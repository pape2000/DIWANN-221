// Sessions administrateur : cookie HttpOnly signé (HMAC-SHA256) + enregistrement
// côté serveur (Blob). La déconnexion supprime l'enregistrement : le cookie devient inutilisable.
import crypto from 'node:crypto';
import { createSessionRecord, sessionRecordExists, deleteSessionRecord } from './store.js';
import { httpError } from './http.js';

const COOKIE = 'diwaan_admin';
const MAX_AGE = 60 * 60 * 24 * 180; // 180 jours : la connexion reste ouverte
const verifiedCache = new Map(); // sid → expiration du cache mémoire (ms)

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET manquant');
  return s;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sign = (payload) => crypto.createHmac('sha256', secret()).update(payload).digest('base64url');

function parseCookies(request) {
  const out = {};
  (request.headers.get('cookie') || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function cookieHeader(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function checkAccessCode(input) {
  const expected = process.env.ADMIN_ACCESS_CODE;
  if (!expected) throw new Error('ADMIN_ACCESS_CODE manquant');
  const a = crypto.createHash('sha256').update(String(input ?? '').trim()).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function createSession(request) {
  const sid = crypto.randomBytes(24).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  await createSessionRecord(sid, {
    createdAt: new Date().toISOString(),
    userAgent: (request.headers.get('user-agent') || '').slice(0, 200),
  });
  const payload = b64url(JSON.stringify({ sid, exp }));
  return cookieHeader(`${payload}.${sign(payload)}`, MAX_AGE);
}

function decodeToken(request) {
  const raw = parseCookies(request)[COOKIE];
  if (!raw) return null;
  const [payload, mac] = raw.split('.');
  if (!payload || !mac) return null;
  const expected = sign(payload);
  if (expected.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(mac))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.sid || !data.exp || data.exp * 1000 < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export async function getSession(request) {
  const token = decodeToken(request);
  if (!token) return null;
  const cached = verifiedCache.get(token.sid);
  if (cached && cached > Date.now()) return token;
  if (!(await sessionRecordExists(token.sid))) return null;
  verifiedCache.set(token.sid, Date.now() + 20_000);
  return token;
}

export async function destroySession(request) {
  const token = decodeToken(request);
  if (token) {
    verifiedCache.delete(token.sid);
    await deleteSessionRecord(token.sid);
  }
  return cookieHeader('', 0);
}

// Protection CSRF : les appels d'écriture doivent venir du gestionnaire lui-même.
export function assertSameOrigin(request) {
  if (request.headers.get('x-diwaan-admin') !== '1') throw httpError(403, 'Requête refusée.');
  const origin = request.headers.get('origin');
  if (origin) {
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    if (new URL(origin).host !== host) throw httpError(403, 'Origine refusée.');
  }
}

export async function requireAdmin(request, { write = false } = {}) {
  if (write) assertSameOrigin(request);
  const session = await getSession(request);
  if (!session) throw httpError(401, 'Session expirée. Veuillez vous reconnecter.');
  return session;
}
