// POST /api/migrate (admin) : première mise en service.
// Reprend les données de l'ancien index.html (migration/seed.json), téléverse
// les images dans le stockage et crée le catalogue central. Sans effet si déjà fait.
import { json, handleError } from './_lib/http.js';
import { requireAdmin } from './_lib/auth.js';
import { readCatalog, writeCatalog, loadSeed, externalizeImages, validateCatalog, catalogVersion } from './_lib/store.js';


export async function POST(request) {
  try {
    await requireAdmin(request, { write: true });
    const cur = await readCatalog();
    if (cur) return json({ ok: true, already: true, version: catalogVersion(cur.data) });
    const seed = await loadSeed();
    const { data, uploaded } = await externalizeImages(seed);
    const saved = await writeCatalog(validateCatalog(data), { current: null });
    return json({ ok: true, uploaded, version: catalogVersion(saved.data), products: saved.data.products.length });
  } catch (err) {
    return handleError(err);
  }
}
