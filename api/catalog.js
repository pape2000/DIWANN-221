// GET /api/catalog            → contenu public du site (lu par le site et le gestionnaire)
// PUT /api/catalog            → { baseVersion, data } enregistre les modifications (admin)
import { json, readJsonBody, handleError } from './_lib/http.js';
import { requireAdmin } from './_lib/auth.js';
import { readCatalog, writeCatalog, validateCatalog, catalogVersion } from './_lib/store.js';

export async function GET(request) {
  try {
    const admin = new URL(request.url).searchParams.get('admin') === '1';
    if (admin) await requireAdmin(request);
    const cur = await readCatalog();
    if (!cur) return json({ migrated: false, data: null, version: 0 }, 200);
    const headers = admin
      ? { 'Cache-Control': 'no-store' }
      : { 'Cache-Control': 'public, max-age=0, must-revalidate', 'CDN-Cache-Control': 'max-age=5, stale-while-revalidate=20' };
    return json({ migrated: true, version: catalogVersion(cur.data), data: cur.data }, 200, headers);
  } catch (err) {
    return handleError(err);
  }
}

export async function PUT(request) {
  try {
    await requireAdmin(request, { write: true });
    const body = await readJsonBody(request, 4_000_000);
    const data = validateCatalog(body.data);
    const saved = await writeCatalog(data, { baseVersion: body.baseVersion });
    return json({ ok: true, version: catalogVersion(saved.data), updatedAt: saved.data._meta.updatedAt });
  } catch (err) {
    return handleError(err);
  }
}
