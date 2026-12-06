// POST /api/auth?action=login   { code }  → ouvre une session (cookie HttpOnly)
// POST /api/auth?action=logout           → supprime la session
// GET  /api/auth                          → { authenticated }
import { json, readJsonBody, handleError, clientIp, httpError } from './_lib/http.js';
import { checkAccessCode, createSession, destroySession, getSession, assertSameOrigin } from './_lib/auth.js';

const attempts = new Map(); // ip → { count, until }
const WINDOW = 15 * 60 * 1000;
const MAX_FAILS = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function GET(request) {
  try {
    const session = await getSession(request);
    return json({ authenticated: !!session });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request) {
  try {
    assertSameOrigin(request);
    const action = new URL(request.url).searchParams.get('action');

    if (action === 'logout') {
      const cookie = await destroySession(request);
      return json({ ok: true }, 200, { 'Set-Cookie': cookie });
    }

    if (action === 'login') {
      const ip = clientIp(request);
      const now = Date.now();
      const rec = attempts.get(ip);
      if (rec && rec.until > now && rec.count >= MAX_FAILS) {
        throw httpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.');
      }
      const { code } = await readJsonBody(request, 2000);
      if (!checkAccessCode(code)) {
        const next = rec && rec.until > now ? { count: rec.count + 1, until: rec.until } : { count: 1, until: now + WINDOW };
        attempts.set(ip, next);
        await sleep(700);
        throw httpError(401, 'Code d’accès incorrect.');
      }
      attempts.delete(ip);
      const cookie = await createSession(request);
      return json({ ok: true }, 200, { 'Set-Cookie': cookie });
    }

    throw httpError(400, 'Action inconnue.');
  } catch (err) {
    return handleError(err);
  }
}
