// Source de données centrale DIWAAN 221 : Vercel Blob (stockage privé).
//   data/catalog.json          → contenu du site (produits, collections, textes, images…)
//   data/history/<ts>.json      → sauvegarde automatique avant chaque modification
//   media/<sha256>.<ext>        → images (noms immuables, servies via /media/…)
//   orders/<id>.json            → commandes clients
//   sessions/<sid>.json         → sessions administrateur actives
import { get, put, del, list } from '@vercel/blob';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { httpError } from './http.js';

const CATALOG_PATH = 'data/catalog.json';
const ACCESS = { access: 'private' };

let catalogCache = null; // { etag, text, data } — cache mémoire de l'instance

async function streamToText(stream) {
  return await new Response(stream).text();
}

/* ─────────────────────────── CATALOGUE ─────────────────────────── */

export async function readCatalog() {
  const result = await get(CATALOG_PATH, {
    ...ACCESS,
    useCache: false, // toujours la dernière version écrite
    ifNoneMatch: catalogCache?.etag,
  });
  if (!result) {
    catalogCache = null;
    return null;
  }
  if (result.statusCode === 304 && catalogCache) return catalogCache;
  const text = await streamToText(result.stream);
  catalogCache = { etag: result.blob.etag, text, data: JSON.parse(text) };
  return catalogCache;
}

export function catalogVersion(data) {
  return Number(data?._meta?.version) || 0;
}

export async function writeCatalog(newData, { baseVersion, current } = {}) {
  const cur = current === undefined ? await readCatalog() : current;
  const curVersion = cur ? catalogVersion(cur.data) : 0;
  if (baseVersion != null && Number(baseVersion) !== curVersion) {
    throw httpError(409, 'Le contenu a été modifié ailleurs entre-temps. Rechargez les données.', {
      currentVersion: curVersion,
    });
  }
  if (cur) {
    // Sauvegarde de la version précédente (aucune donnée n'est perdue).
    await put(`data/history/${Date.now()}-v${curVersion}.json`, cur.text, {
      ...ACCESS,
      contentType: 'application/json',
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  }
  const data = { ...newData, _meta: { version: curVersion + 1, updatedAt: new Date().toISOString() } };
  const text = JSON.stringify(data);
  const res = await put(CATALOG_PATH, text, {
    ...ACCESS,
    contentType: 'application/json',
    addRandomSuffix: false,
    allowOverwrite: true,
    ...(cur ? { ifMatch: cur.etag } : {}),
  }).catch((err) => {
    if (err?.name === 'BlobPreconditionFailedError' || /precondition/i.test(err?.message || '')) {
      throw httpError(409, 'Une autre modification vient d’être enregistrée. Rechargez les données.');
    }
    throw err;
  });
  catalogCache = { etag: res.etag, text, data };
  return catalogCache;
}

/* ─────────────────────────── VALIDATION ─────────────────────────── */

const TOP_KEYS = ['brand', 'hero', 'collections', 'products', 'logo', 'favicon', 'footerLogo',
  'deliveryModes', 'orderEmail', 'siteMessages', 'emailjs'];
const MAX_CATALOG_BYTES = 3_500_000;

function isImageRef(v) {
  return typeof v === 'string' && (v === '' || /^\/(media|assets)\/[A-Za-z0-9._-]+$/.test(v) || /^https:\/\//.test(v));
}

function checkStrings(value, where) {
  if (typeof value === 'string') {
    if (value.startsWith('data:')) throw httpError(422, `Image non téléversée dans ${where}.`);
    if (value.length > 20000) throw httpError(422, `Texte trop long dans ${where}.`);
    return;
  }
  if (Array.isArray(value)) value.forEach((v, i) => checkStrings(v, `${where}[${i}]`));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => checkStrings(v, `${where}.${k}`));
}

export function validateCatalog(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(422, 'Données invalides.');
  const data = {};
  for (const k of TOP_KEYS) if (input[k] !== undefined) data[k] = input[k];
  if (!Array.isArray(data.products)) throw httpError(422, 'La liste des produits est obligatoire.');
  if (data.products.length > 3000) throw httpError(422, 'Trop de produits.');
  const ids = new Set();
  data.products.forEach((p, i) => {
    if (!p || typeof p !== 'object') throw httpError(422, `Produit #${i + 1} invalide.`);
    if (typeof p.id !== 'string' || !p.id.trim() || p.id.length > 160) throw httpError(422, `Identifiant du produit #${i + 1} invalide.`);
    if (ids.has(p.id)) throw httpError(422, `Identifiant en double : ${p.id}`);
    ids.add(p.id);
    if (typeof p.name !== 'string' || !p.name.trim()) throw httpError(422, `Nom manquant pour le produit ${p.id}.`);
    if (!Number.isFinite(Number(p.price)) || Number(p.price) < 0) throw httpError(422, `Prix invalide pour « ${p.name} ».`);
    for (const f of ['img']) if (p[f] != null && !isImageRef(p[f])) throw httpError(422, `Image invalide pour « ${p.name} ».`);
    if (Array.isArray(p.images) && !p.images.every(isImageRef)) throw httpError(422, `Image invalide pour « ${p.name} ».`);
  });
  if (data.collections != null) {
    if (!Array.isArray(data.collections)) throw httpError(422, 'Collections invalides.');
    data.collections.forEach((c, i) => {
      if (!c || typeof c.name !== 'string' || !c.name.trim()) throw httpError(422, `Collection #${i + 1} sans nom.`);
      if (c.cover != null && !isImageRef(c.cover)) throw httpError(422, `Image de la collection « ${c.name} » invalide.`);
    });
  }
  for (const f of ['hero', 'logo', 'favicon', 'footerLogo']) {
    if (data[f] != null && !isImageRef(data[f])) throw httpError(422, `Image « ${f} » invalide.`);
  }
  if (data.deliveryModes != null && (typeof data.deliveryModes !== 'object' || Array.isArray(data.deliveryModes))) {
    throw httpError(422, 'Modes de livraison invalides.');
  }
  checkStrings(data, 'catalogue');
  if (JSON.stringify(data).length > MAX_CATALOG_BYTES) throw httpError(413, 'Catalogue trop volumineux.');
  return data;
}

/* ─────────────────────────── MÉDIAS ─────────────────────────── */

const IMAGE_TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
};
export const MEDIA_NAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp|gif|avif)$/;
const EXT_TYPES = Object.fromEntries(Object.entries(IMAGE_TYPES).map(([t, e]) => [e, t]));

function sniffImageType(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buf.slice(4, 12).toString('ascii').startsWith('ftypavi')) return 'image/avif';
  return null;
}

export async function storeImage(buf) {
  const type = sniffImageType(buf);
  if (!type) throw httpError(415, 'Format d’image non pris en charge (JPEG, PNG, WebP, GIF, AVIF).');
  if (buf.length > 4_000_000) throw httpError(413, 'Image trop volumineuse (4 Mo maximum).');
  const name = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32) + '.' + IMAGE_TYPES[type];
  await put(`media/${name}`, buf, {
    ...ACCESS,
    contentType: type,
    addRandomSuffix: false,
    allowOverwrite: true, // même contenu ⇒ même nom : réécriture sans effet
  });
  return `/media/${name}`;
}

export async function readImage(name) {
  if (!MEDIA_NAME_RE.test(name)) return null;
  const result = await get(`media/${name}`, ACCESS);
  if (!result || result.statusCode !== 200) return null;
  return { stream: result.stream, type: EXT_TYPES[name.split('.').pop()] || result.blob.contentType };
}

/* ─────────────────────────── MIGRATION ─────────────────────────── */

export async function loadSeed() {
  const file = path.join(process.cwd(), 'migration', 'seed.json');
  return JSON.parse(await readFile(file, 'utf8'));
}

// Remplace chaque image base64 par une image stockée dans Blob.
export async function externalizeImages(value) {
  const uploads = new Map();
  const collect = (v) => {
    if (typeof v === 'string' && v.startsWith('data:image/')) uploads.set(v, null);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  collect(value);
  const entries = [...uploads.keys()];
  for (let i = 0; i < entries.length; i += 6) {
    await Promise.all(entries.slice(i, i + 6).map(async (uri) => {
      const buf = Buffer.from(uri.split(',', 2)[1], 'base64');
      uploads.set(uri, await storeImage(buf));
    }));
  }
  const replace = (v) => {
    if (typeof v === 'string' && uploads.has(v)) return uploads.get(v);
    if (Array.isArray(v)) return v.map(replace);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replace(x)]));
    return v;
  };
  return { data: replace(value), uploaded: entries.length };
}

/* ─────────────────────────── SESSIONS ─────────────────────────── */

export async function createSessionRecord(sid, info) {
  await put(`sessions/${sid}.json`, JSON.stringify(info), {
    ...ACCESS, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true,
  });
}

export async function sessionRecordExists(sid) {
  const r = await get(`sessions/${sid}.json`, { ...ACCESS, useCache: false });
  if (r?.stream) await r.stream.cancel().catch(() => {});
  return !!r && r.statusCode === 200;
}

export async function deleteSessionRecord(sid) {
  await del(`sessions/${sid}.json`).catch(() => {});
}

/* ─────────────────────────── COMMANDES ─────────────────────────── */

export const ORDER_ID_RE = /^[0-9]{13}-[a-z0-9]{6}$/;

export async function saveOrder(id, order) {
  await put(`orders/${id}.json`, JSON.stringify(order), {
    ...ACCESS, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true,
  });
}

export async function readOrder(id) {
  if (!ORDER_ID_RE.test(id)) return null;
  const r = await get(`orders/${id}.json`, { ...ACCESS, useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await streamToText(r.stream));
}

export async function listOrders(limit = 300) {
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix: 'orders/', limit: 1000, cursor });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor && blobs.length < 5000);
  blobs.sort((a, b) => (a.pathname < b.pathname ? 1 : -1)); // plus récentes d'abord
  const ids = blobs.slice(0, limit).map((b) => b.pathname.slice('orders/'.length, -'.json'.length));
  const orders = [];
  for (let i = 0; i < ids.length; i += 10) {
    const batch = await Promise.all(ids.slice(i, i + 10).map((id) => readOrder(id).catch(() => null)));
    orders.push(...batch.filter(Boolean));
  }
  return orders;
}
