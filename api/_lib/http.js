// Helpers HTTP communs aux fonctions DIWAAN 221.

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

export function html(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

export async function readJsonBody(request, maxBytes) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len && len > maxBytes) throw httpError(413, 'Requête trop volumineuse.');
  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length > maxBytes) throw httpError(413, 'Requête trop volumineuse.');
  try {
    return JSON.parse(buf.toString('utf8') || '{}');
  } catch {
    throw httpError(400, 'JSON invalide.');
  }
}

export function httpError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.extra = extra;
  return err;
}

export function handleError(err) {
  if (err && err.status) return json({ error: err.message, ...err.extra }, err.status);
  console.error('[diwaan] erreur serveur', err);
  return json({ error: 'Erreur interne du serveur.' }, 500);
}

export function clientIp(request) {
  return (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}
