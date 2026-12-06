// GET  /media/<nom>  (réécrit vers /api/media?name=<nom>) → image, mise en cache longue durée
// POST /api/media     corps binaire (image/*) → { url } (admin)
import { json, handleError, httpError } from './_lib/http.js';
import { requireAdmin } from './_lib/auth.js';
import { readImage, storeImage } from './_lib/store.js';

export async function GET(request) {
  try {
    const name = new URL(request.url).searchParams.get('name') || '';
    const img = await readImage(name);
    if (!img) return new Response('Image introuvable', { status: 404, headers: { 'Cache-Control': 'public, max-age=60' } });
    return new Response(img.stream, {
      headers: {
        'Content-Type': img.type,
        // Le nom est l'empreinte du contenu : il ne change jamais → cache permanent.
        'Cache-Control': 'public, max-age=31536000, immutable',
        'CDN-Cache-Control': 'max-age=31536000',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request) {
  try {
    await requireAdmin(request, { write: true });
    const len = Number(request.headers.get('content-length') || 0);
    if (len > 4_200_000) throw httpError(413, 'Image trop volumineuse (4 Mo maximum).');
    const buf = Buffer.from(await request.arrayBuffer());
    if (!buf.length) throw httpError(400, 'Image vide.');
    const url = await storeImage(buf);
    return json({ ok: true, url });
  } catch (err) {
    return handleError(err);
  }
}
