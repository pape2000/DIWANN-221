// /gestionnaire : page de connexion, ou l'administration si la session est valide.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { html, handleError } from './_lib/http.js';
import { getSession } from './_lib/auth.js';

const cache = {};
async function page(name) {
  if (!cache[name]) cache[name] = await readFile(path.join(process.cwd(), 'templates', name), 'utf8');
  return cache[name];
}

const headers = {
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
};

export async function GET(request) {
  try {
    const session = await getSession(request).catch((err) => {
      console.error('[diwaan] vérification de session impossible', err);
      return null;
    });
    return html(await page(session ? 'admin.html' : 'login.html'), 200, headers);
  } catch (err) {
    return handleError(err);
  }
}
