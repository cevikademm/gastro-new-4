// stripe-webhook — Stripe PaymentIntent olaylarını alır
// ============================================================
// POST /stripe-webhook   (verify_jwt = false; kimlik = Stripe imzası)
//
// İmza STRIPE_WEBHOOK_SECRET ile doğrulanır. Sonra:
//   payment_intent.succeeded  → sipariş paid/confirmed, ödeme yöntemi + paid_at yazılır,
//                               müşteriye onay e-postası, İŞLETMEYE "yeni sipariş" e-postası
//   payment_intent.processing → processing (SEPA vb.), işletmeye bilgi e-postası
//   payment_intent.payment_failed → failed
//   charge.refunded           → refunded/cancelled
//
// Stripe Dashboard → Developers → Webhooks:
//   https://<project>.supabase.co/functions/v1/stripe-webhook
//   Olaylar: payment_intent.succeeded, payment_intent.payment_failed,
//            payment_intent.processing, charge.refunded
//
// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY, [RESEND_FROM],
//          [ORDER_INBOX] (varsayılan info@2mcgastro.de)

import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY") || "";
const WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const RESEND_FROM = Deno.env.get("RESEND_FROM") || "2MC Gastro <noreply@2mcgastro.de>";
const ORDER_INBOX = Deno.env.get("ORDER_INBOX") || "info@2mcgastro.de";

const stripe = new Stripe(STRIPE_SECRET, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false },
});

type OrderRow = {
  id: string;
  user_id: string | null;
  order_number: string;
  status: string;
  payment_status: string | null;
  subtotal: number | null;
  shipping_cost: number | null;
  tax: number | null;
  shipping_method: string | null;
  shipping_address_json: Record<string, string> | null;
  items: Array<{ name?: string; quantity?: number; price?: number; product_id?: string }> | null;
  notes: string | null;
};

const ORDER_COLS =
  "id, user_id, order_number, status, payment_status, subtotal, shipping_cost, tax, shipping_method, shipping_address_json, items, notes";

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const eur = (n: number) =>
  n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

async function findOrder(intentId: string): Promise<OrderRow | null> {
  const { data } = await supabase
    .from("gastro_orders")
    .select(ORDER_COLS)
    .eq("payment_intent_id", intentId)
    .maybeSingle();
  return (data as OrderRow | null) ?? null;
}

async function logEvent(orderId: string, type: string, oldValue: string | null, newValue: string, note?: string) {
  try {
    await supabase.from("gastro_order_events").insert({
      order_id: orderId,
      event_type: type,
      old_value: oldValue,
      new_value: newValue,
      note: note ?? null,
    });
  } catch (_) { /* günlük kritik değil */ }
}

async function customerEmail(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const { data } = await supabase.from("profiles").select("email").eq("id", userId).maybeSingle();
  return data?.email || null;
}

async function triggerCustomerMail(template: string, to: string, data: Record<string, unknown>) {
  try {
    await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` },
      body: JSON.stringify({ template, to, data }),
    });
  } catch (err) {
    console.error("[stripe-webhook] customer mail", (err as Error).message);
  }
}

/** İşletmeye "yeni sipariş" bildirimi (Resend, doğrudan). */
async function notifyShop(order: OrderRow, pi: Stripe.PaymentIntent, method: string, state: "paid" | "processing", amountOk: boolean) {
  if (!RESEND_API_KEY) {
    console.error("[stripe-webhook] RESEND_API_KEY yok — işletme bildirimi gönderilemedi");
    return;
  }
  const a = order.shipping_address_json || {};
  const rows = (order.items || [])
    .map((i) =>
      `<tr><td style="padding:4px 8px;border-bottom:1px solid #eee">${esc(i.quantity)} ×</td>` +
      `<td style="padding:4px 8px;border-bottom:1px solid #eee">${esc(i.name)}<br><span style="color:#888;font-size:12px">${esc(i.product_id)}</span></td>` +
      `<td style="padding:4px 8px;border-bottom:1px solid #eee;text-align:right">${eur(Number(i.price || 0) * Number(i.quantity || 0))}</td></tr>`)
    .join("");
  const paidTotal = pi.amount / 100;
  const title = state === "paid" ? "Neue bezahlte Bestellung" : "Neue Bestellung – Zahlung in Bearbeitung";
  const html = `
  <div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;color:#1a1a1a">
    <h2 style="color:#931315;margin:0 0 4px">${title}</h2>
    <p style="margin:0 0 16px;color:#555">Bestellnummer <b>${esc(order.order_number)}</b></p>
    ${amountOk ? "" : `<p style="background:#fff3cd;padding:10px;border-radius:6px"><b>Achtung:</b> Der bei Stripe gezahlte Betrag weicht vom Bestellbetrag ab. Bitte vor dem Versand prüfen.</p>`}
    <table style="border-collapse:collapse;width:100%;font-size:14px">${rows}</table>
    <table style="font-size:14px;margin:12px 0 16px;margin-left:auto">
      <tr><td style="padding:2px 8px">Warenwert netto</td><td style="padding:2px 8px;text-align:right">${eur(Number(order.subtotal || 0))}</td></tr>
      <tr><td style="padding:2px 8px">Versand (${esc(order.shipping_method || "-")})</td><td style="padding:2px 8px;text-align:right">${eur(Number(order.shipping_cost || 0))}</td></tr>
      <tr><td style="padding:2px 8px">MwSt. 19 %</td><td style="padding:2px 8px;text-align:right">${eur(Number(order.tax || 0))}</td></tr>
      <tr><td style="padding:2px 8px"><b>Gezahlt (Stripe)</b></td><td style="padding:2px 8px;text-align:right"><b>${eur(paidTotal)}</b></td></tr>
    </table>
    <p style="font-size:14px;margin:0 0 4px"><b>Zahlungsart:</b> ${esc(method)} · <b>Stripe:</b> ${esc(pi.id)}</p>
    <p style="font-size:14px;margin:12px 0 4px"><b>Lieferadresse</b><br>
      ${esc(a.firstName)} ${esc(a.lastName)}${a.company ? "<br>" + esc(a.company) : ""}<br>
      ${esc(a.address)}<br>${esc(a.postal)} ${esc(a.city)}<br>${esc(a.country)}<br>
      Tel: ${esc(a.phone)}${a.email ? " · " + esc(a.email) : ""}</p>
    ${order.notes ? `<p style="font-size:13px;color:#555"><b>Notiz:</b> ${esc(order.notes)}</p>` : ""}
    <p style="font-size:13px;margin-top:16px"><a href="https://www.2mcgastro.de/admin/orders" style="color:#931315">Im Admin-Bereich öffnen</a></p>
  </div>`;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
      body: JSON.stringify({
        from: RESEND_FROM,
        to: [ORDER_INBOX],
        subject: `${title}: ${order.order_number} – ${eur(paidTotal)}`,
        html,
        ...(a.email ? { reply_to: a.email } : {}),
      }),
    });
    if (!r.ok) console.error("[stripe-webhook] shop mail", r.status, (await r.text()).slice(0, 200));
  } catch (err) {
    console.error("[stripe-webhook] shop mail", (err as Error).message);
  }
}

async function paymentMethodOf(pi: Stripe.PaymentIntent): Promise<string> {
  try {
    const chargeId = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id;
    if (chargeId) {
      const ch = await stripe.charges.retrieve(chargeId);
      const d = ch.payment_method_details;
      if (d?.type === "card" && d.card?.brand) return `card (${d.card.brand})`;
      if (d?.type) return d.type;
    }
  } catch (_) { /* aşağıdaki yedeğe düş */ }
  return (pi.payment_method_types || [])[0] || "unknown";
}

function expectedCents(o: OrderRow): number {
  return Math.round(Number(o.subtotal || 0) * 100) +
    Math.round(Number(o.shipping_cost || 0) * 100) +
    Math.round(Number(o.tax || 0) * 100);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!WEBHOOK_SECRET) return new Response("Webhook secret not configured", { status: 500 });

  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing signature", { status: 400 });

  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, signature, WEBHOOK_SECRET);
  } catch (_) {
    return new Response("Signature verification failed", { status: 400 });
  }

  try {
    switch (event.type) {
      case "payment_intent.succeeded": {
        const pi = event.data.object as Stripe.PaymentIntent;
        const order = await findOrder(pi.id);
        if (!order) break;
        if (order.payment_status === "paid") break; // tekrar gelen olay: e-posta yineleme
        const method = await paymentMethodOf(pi);
        const amountOk = pi.amount === expectedCents(order);
        await supabase.from("gastro_orders").update({
          payment_status: "paid",
          status: order.status === "pending" ? "confirmed" : order.status,
          payment_method: method,
          paid_at: new Date().toISOString(),
        }).eq("id", order.id);
        await logEvent(order.id, "payment", order.payment_status, "paid",
          `${method} · ${(pi.amount / 100).toFixed(2)} ${pi.currency.toUpperCase()}${amountOk ? "" : " · TUTAR UYUŞMUYOR"}`);
        const to = await customerEmail(order.user_id);
        if (to) {
          await triggerCustomerMail("order-confirmation", to, {
            orderNumber: order.order_number,
            total: `${(pi.amount / 100).toFixed(2)} ${pi.currency.toUpperCase()}`,
          });
        }
        await notifyShop(order, pi, method, "paid", amountOk);
        break;
      }
      case "payment_intent.processing": {
        const pi = event.data.object as Stripe.PaymentIntent;
        const order = await findOrder(pi.id);
        if (!order || order.payment_status === "paid" || order.payment_status === "processing") break;
        const method = (pi.payment_method_types || [])[0] || "unknown";
        await supabase.from("gastro_orders").update({ payment_status: "processing", payment_method: method }).eq("id", order.id);
        await logEvent(order.id, "payment", order.payment_status, "processing", method);
        await notifyShop(order, pi, method, "processing", pi.amount === expectedCents(order));
        break;
      }
      case "payment_intent.payment_failed": {
        const pi = event.data.object as Stripe.PaymentIntent;
        const order = await findOrder(pi.id);
        if (!order || order.payment_status === "paid") break;
        await supabase.from("gastro_orders").update({ payment_status: "failed" }).eq("id", order.id);
        await logEvent(order.id, "payment", order.payment_status, "failed");
        break;
      }
      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        if (!charge.payment_intent) break;
        const order = await findOrder(String(charge.payment_intent));
        if (!order) break;
        const full = charge.amount_refunded >= charge.amount;
        await supabase.from("gastro_orders").update(
          full ? { payment_status: "refunded", status: "cancelled" } : { payment_status: "partially_refunded" },
        ).eq("id", order.id);
        await logEvent(order.id, "payment", order.payment_status, full ? "refunded" : "partially_refunded",
          `${(charge.amount_refunded / 100).toFixed(2)} ${charge.currency.toUpperCase()}`);
        break;
      }
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[stripe-webhook]", (err as Error).message);
    return new Response("Webhook handler error", { status: 500 });
  }
});
