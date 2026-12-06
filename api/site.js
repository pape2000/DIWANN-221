// Rendu du site public : modèle HTML + données à jour issues du catalogue central.
// Aucune modification de contenu ne nécessite de redéploiement.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { html, handleError } from './_lib/http.js';
import { readCatalog, loadSeed } from './_lib/store.js';

let template = null;

async function getTemplate() {
  if (!template) template = await readFile(path.join(process.cwd(), 'templates', 'site.html'), 'utf8');
  return template;
}

// JSON sûr à l'intérieur d'une balise <script>
const safeJson = (data) => JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export async function GET() {
  try {
    const [tpl, cur] = await Promise.all([getTemplate(), readCatalog().catch((err) => {
      console.error('[diwaan] lecture du catalogue impossible', err);
      return null;
    })]);
    const data = cur ? cur.data : await loadSeed(); // filet de sécurité avant la première migration
    const body = tpl.replace('__DIWAAN_DATA__', () => safeJson(data));
    return html(body, 200, {
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'CDN-Cache-Control': cur ? 'max-age=5, stale-while-revalidate=20' : 'no-store',
    });
  } catch (err) {
    return handleError(err);
  }
}
