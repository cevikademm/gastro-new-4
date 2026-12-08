// notify-invoice-order — "Kauf auf Rechnung" siparişi için bildirim e-postaları
// ==========================================================================
// POST /notify-invoice-order   Body: { order_id: string }   (verify_jwt = true)
//
// Stripe ödemesi olmayan faturalı siparişte webhook devreye girmez; bu fonksiyon
// işletmeye (ORDER_INBOX) ve müşteriye bilgi e-postası yollar.
//  - Çağıranın JWT'si doğrulanır; sipariş o kullanıcıya ait ve payment_method='invoice'
//    değilse 404. Tutarlar DB'den okunur.
//  - Aynı sipariş için yalnız bir kez gönderir (gastro_order_events: invoice_notified).
//
// Secrets: RESEND_API_KEY, [RESEND_FROM], [ORDER_INBOX] (varsayılan info@2mcgastro.de)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") || "";
const RESEND_FROM = Deno.env.get("RESEND_FROM") || "2MC Gastro <noreply@2mcgastro.de>";
const ORDER_INBOX = Deno.env.get("ORDER_INBOX") || "info@2mcgastro.de";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const eur = (n: number) =>
  n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";

async function sendMail(to: string, subject: string, html: string, replyTo?: string): Promise<boolean> {
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
      body: JSON.stringify({ from: RESEND_FROM, to: [to], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    if (!r.ok) console.error("[notify-invoice-order] mail", r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } catch (err) {
    console.error("[notify-invoice-order] mail", (err as Error).message);
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  const user = userData?.user;
  if (userErr || !user) return json({ error: "Unauthorized" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    const order_id = typeof body?.order_id === "string" ? body.order_id : "";
    if (!order_id) return json({ error: "order_id required" }, 400);

    const { data: order } = await supabase
      .from("gastro_orders")
      .select("id, user_id, order_number, subtotal, shipping_cost, tax, shipping_method, shipping_address_json, items, notes, payment_method, priced_by_server")
      .eq("id", order_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!order || order.payment_method !== "invoice" || order.priced_by_server !== true) {
      return json({ error: "Order not found" }, 404);
    }

    const { data: already } = await supabase
      .from("gastro_order_events")
      .select("id")
      .eq("order_id", order.id)
      .eq("event_type", "invoice_notified")
      .limit(1);
    if (already && already.length > 0) return json({ ok: true, already: true });

    if (!RESEND_API_KEY) return json({ error: "Mail not configured" }, 500);

    const { data: profile } = await supabase
      .from("profiles").select("email, full_name, company, vat_number, tax_id").eq("id", user.id).maybeSingle();

    const a = (order.shipping_address_json || {}) as Record<string, string>;
    const items = (order.items || []) as Array<{ name?: string; quantity?: number; price?: number; product_id?: string }>;
    const net = Number(order.subtotal || 0);
    const ship = Number(order.shipping_cost || 0);
    const tax = Number(order.tax || 0);
    const gross = Math.round((net + ship + tax) * 100) / 100;

    const rows = items.map((i) =>
      `<tr><td style="padding:4px 8px;border-bottom:1px solid #eee">${esc(i.quantity)} ×</td>` +
      `<td style="padding:4px 8px;border-bottom:1px solid #eee">${esc(i.name)}<br><span style="color:#888;font-size:12px">${esc(i.product_id)}</span></td>` +
      `<td style="padding:4px 8px;border-bottom:1px solid #eee;text-align:right">${eur(Number(i.price || 0) * Number(i.quantity || 0))}</td></tr>`).join("");
    const totals = `
      <table style="font-size:14px;margin:12px 0 16px;margin-left:auto">
        <tr><td style="padding:2px 8px">Warenwert netto</td><td style="padding:2px 8px;text-align:right">${eur(net)}</td></tr>
        <tr><td style="padding:2px 8px">Versand (${esc(order.shipping_method || "-")})</td><td style="padding:2px 8px;text-align:right">${eur(ship)}</td></tr>
        <tr><td style="padding:2px 8px">MwSt. 19 %</td><td style="padding:2px 8px;text-align:right">${eur(tax)}</td></tr>
        <tr><td style="padding:2px 8px"><b>Gesamtbetrag</b></td><td style="padding:2px 8px;text-align:right"><b>${eur(gross)}</b></td></tr>
      </table>`;
    const address = `${esc(a.firstName)} ${esc(a.lastName)}${a.company ? "<br>" + esc(a.company) : ""}<br>
      ${esc(a.address)}<br>${esc(a.postal)} ${esc(a.city)}<br>${esc(a.country)}`;
    const wrap = (inner: string) =>
      `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;color:#1a1a1a">${inner}</div>`;

    // 1) İşletme
    const shopOk = await sendMail(
      ORDER_INBOX,
      `Neue Bestellung auf Rechnung: ${order.order_number} – ${eur(gross)}`,
      wrap(`
        <h2 style="color:#931315;margin:0 0 4px">Neue Bestellung – Kauf auf Rechnung</h2>
        <p style="margin:0 0 12px;color:#555">Bestellnummer <b>${esc(order.order_number)}</b></p>
        <p style="background:#fff3cd;padding:10px;border-radius:6px;font-size:14px"><b>Noch nicht bezahlt.</b> Bitte Bestellung prüfen, Rechnung stellen und erst nach Freigabe versenden.</p>
        <table style="border-collapse:collapse;width:100%;font-size:14px">${rows}</table>
        ${totals}
        <p style="font-size:14px;margin:0 0 4px"><b>Kunde:</b> ${esc(profile?.full_name)}${profile?.company ? " · " + esc(profile.company) : ""} · ${esc(profile?.email || a.email)}</p>
        <p style="font-size:14px;margin:0 0 4px"><b>USt-IdNr./Steuernr.:</b> ${esc(profile?.vat_number || profile?.tax_id || "–")}</p>
        <p style="font-size:14px;margin:12px 0 4px"><b>Lieferadresse</b><br>${address}<br>Tel: ${esc(a.phone)}</p>
        ${order.notes ? `<p style="font-size:13px;color:#555"><b>Notiz:</b> ${esc(order.notes)}</p>` : ""}
        <p style="font-size:13px;margin-top:16px"><a href="https://www.2mcgastro.de/admin/orders" style="color:#931315">Im Admin-Bereich öffnen</a></p>`),
      profile?.email || a.email || undefined,
    );

    // 2) Müşteri
    const customerTo = profile?.email || a.email;
    let customerOk = false;
    if (customerTo) {
      customerOk = await sendMail(
        customerTo,
        `Ihre Bestellung ${order.order_number} bei 2MC Gastro`,
        wrap(`
          <h2 style="color:#931315;margin:0 0 4px">Vielen Dank für Ihre Bestellung</h2>
          <p style="margin:0 0 12px;color:#555">Bestellnummer <b>${esc(order.order_number)}</b> · Zahlungsart: Kauf auf Rechnung</p>
          <p style="font-size:14px">Wir haben Ihre Bestellung erhalten und prüfen sie. Die Rechnung erhalten Sie separat per E-Mail. Der Versand erfolgt nach Freigabe.</p>
          <table style="border-collapse:collapse;width:100%;font-size:14px">${rows}</table>
          ${totals}
          <p style="font-size:14px;margin:12px 0 4px"><b>Lieferadresse</b><br>${address}</p>
          <p style="font-size:13px;color:#555;margin-top:16px">Fragen? info@2mcgastro.de · +49 1515 2271231</p>
          <p style="font-size:12px;color:#888">2MC Gastro · Inhaber: Metehan Çevik · Bergisch Gladbacher Str. 172 · 51063 Köln</p>`),
        ORDER_INBOX,
      );
    }

    if (shopOk) {
      await supabase.from("gastro_order_events").insert({
        order_id: order.id, event_type: "invoice_notified", new_value: customerOk ? "shop+customer" : "shop",
      });
    }
    return json({ ok: shopOk, customer: customerOk }, shopOk ? 200 : 502);
  } catch (err) {
    console.error("[notify-invoice-order]", (err as Error).message);
    return json({ error: "Notification failed" }, 500);
  }
});
