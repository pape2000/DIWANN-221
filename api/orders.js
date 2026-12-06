// POST  /api/orders   (public) → enregistre une commande ; prix recalculés côté serveur
// GET   /api/orders   (admin)  → liste des commandes
// PATCH /api/orders   (admin)  → { id, status } met à jour le statut
import crypto from 'node:crypto';
import { json, readJsonBody, handleError, httpError, clientIp } from './_lib/http.js';
import { requireAdmin } from './_lib/auth.js';
import { readCatalog, saveOrder, readOrder, listOrders, loadSeed, ORDER_ID_RE } from './_lib/store.js';

const STATUSES = ['Nouvelle', 'Confirmée', 'En préparation', 'Expédiée', 'Livrée', 'Annulée'];
const recent = new Map(); // ip → [timestamps] (anti-abus simple)

const str = (v, max) => String(v ?? '').trim().slice(0, max);

export async function POST(request) {
  try {
    const ip = clientIp(request);
    const now = Date.now();
    const hits = (recent.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (hits.length >= 10) throw httpError(429, 'Trop de commandes envoyées. Réessayez plus tard.');

    const body = await readJsonBody(request, 60_000);
    const customer = {
      firstName: str(body.customer?.firstName, 80),
      lastName: str(body.customer?.lastName, 80),
      phone: str(body.customer?.phone, 40),
      address: str(body.customer?.address, 500),
    };
    if (!customer.firstName || !customer.lastName || !customer.phone || !customer.address) {
      throw httpError(422, 'Veuillez remplir tous les champs obligatoires.');
    }
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) throw httpError(422, 'Panier invalide.');

    const cur = await readCatalog();
    const catalog = cur ? cur.data : await loadSeed();
    const products = new Map((catalog.products || []).map((p) => [String(p.id), p]));

    const items = body.items.map((it) => {
      const p = products.get(String(it?.id));
      if (!p) throw httpError(422, 'Un produit du panier n’est plus disponible.');
      const qty = Math.floor(Number(it.qty));
      if (!(qty >= 1 && qty <= 999)) throw httpError(422, 'Quantité invalide.');
      const stock = Number(p.stock);
      if (Number.isFinite(stock) && p.stock != null && (stock <= 0 || qty > stock)) {
        throw httpError(422, `Stock insuffisant pour « ${p.name} ».`);
      }
      const unitPrice = Math.max(0, Number(p.price) || 0);
      return {
        id: p.id, name: p.name,
        image: (Array.isArray(p.images) && p.images[0]) || p.img || '',
        color: str(it.color, 60), size: str(it.size, 60),
        qty, unitPrice, total: unitPrice * qty,
      };
    });

    const modes = Object.entries(catalog.deliveryModes || {})
      .filter(([, d]) => d && d.enabled === true && String(d.label || '').trim() && Number(d.price) >= 0);
    let deliveryKey = str(body.deliveryKey, 80);
    if (!deliveryKey && modes.length === 1) deliveryKey = modes[0][0];
    if (modes.length > 1 && !modes.some(([k]) => k === deliveryKey)) throw httpError(422, 'Veuillez choisir votre mode de livraison.');
    const mode = modes.find(([k]) => k === deliveryKey)?.[1];
    const delivery = { key: mode ? deliveryKey : '', label: mode?.label || '', price: mode ? Number(mode.price) || 0 : 0, desc: mode?.desc || '' };

    const subtotal = items.reduce((t, i) => t + i.total, 0);
    const date = new Date();
    const id = `${date.getTime()}-${crypto.randomBytes(4).toString('hex').slice(0, 6)}`;
    const orderNumber = `DW-${date.getFullYear()}-${String(date.getTime()).slice(-6)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const order = {
      id, orderNumber, order_number: orderNumber,
      createdAt: date.toISOString(), created_at: date.toISOString(),
      customer, items, delivery, subtotal, total: subtotal + delivery.price,
      status: 'Nouvelle', notification: 'pending',
    };
    await saveOrder(id, order);
    hits.push(now);
    recent.set(ip, hits);
    return json({ ok: true, order }, 201);
  } catch (err) {
    return handleError(err);
  }
}

export async function GET(request) {
  try {
    await requireAdmin(request);
    const orders = await listOrders();
    return json({ ok: true, orders });
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(request) {
  try {
    const body = await readJsonBody(request, 5000);
    const id = String(body.id || '');
    if (!ORDER_ID_RE.test(id)) throw httpError(422, 'Commande invalide.');
    // La notification e-mail est signalée par le client juste après l'envoi : seul ce champ est public.
    if (body.notification && !body.status) {
      const order = await readOrder(id);
      if (!order) throw httpError(404, 'Commande introuvable.');
      if (order.notification === 'pending' && ['sent', 'failed'].includes(body.notification)) {
        order.notification = body.notification;
        order.notificationAt = new Date().toISOString();
        await saveOrder(id, order);
      }
      return json({ ok: true });
    }
    await requireAdmin(request, { write: true });
    if (!STATUSES.includes(body.status)) throw httpError(422, 'Statut invalide.');
    const order = await readOrder(id);
    if (!order) throw httpError(404, 'Commande introuvable.');
    order.status = body.status;
    order.updatedAt = new Date().toISOString();
    await saveOrder(id, order);
    return json({ ok: true, order });
  } catch (err) {
    return handleError(err);
  }
}
