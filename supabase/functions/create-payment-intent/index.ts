// create-payment-intent — Stripe PaymentIntent (kart, SEPA, Klarna …)
// =======================================================================
// POST /create-payment-intent
// Body: { order_id: string }
//
// Kurallar:
//  - SATIŞ ŞALTERİ: app_settings.sales_enabled 'true' değilse ödeme açılmaz (503).
//  - Çağıranın JWT'si doğrulanır; sipariş o kullanıcıya ait değilse 404.
//  - Yalnız SUNUCUNUN fiyatlandırdığı siparişe ödeme açılır
//    (gastro_orders.priced_by_server = true → create_gastro_order RPC'si).
//  - Tahsil edilen tutar = subtotal + shipping_cost + tax (hepsi DB'den).
//    İstemciden tutar ALINMAZ.
//  - Ödenmiş / iptal edilmiş siparişe yeni ödeme açılmaz.
//  - Aynı sipariş için açık bir PaymentIntent varsa yenisi yaratılmaz.

import Stripe from "https://esm.sh/stripe@14.21.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const stripe = new Stripe(STRIPE_SECRET, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false },
});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

async function salesEnabled(): Promise<boolean> {
  const { data, error } = await supabase
    .from("app_settings")
    .select("value")
    .eq("key", "sales_enabled")
    .maybeSingle();
  if (error || !data) return false;
  return String(data.value).trim().toLowerCase() === "true";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // 0) Satış şalteri
  if (!(await salesEnabled())) {
    return json({ error: "Online ordering is temporarily unavailable", code: "sales_paused" }, 503);
  }

  if (!STRIPE_SECRET) return json({ error: "STRIPE_SECRET_KEY not set" }, 500);

  // 1) Kimlik: JWT'den kullanıcı (body'ye güvenilmez)
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  const user = userData?.user;
  if (userErr || !user) return json({ error: "Unauthorized" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    const order_id = typeof body?.order_id === "string" ? body.order_id : "";
    if (!order_id) return json({ error: "order_id required" }, 400);

    // 2) Sahiplik + tutar sunucudan
    const { data: order, error: orderErr } = await supabase
      .from("gastro_orders")
      .select(
        "id, user_id, order_number, currency, subtotal, shipping_cost, tax, priced_by_server, status, payment_status, payment_intent_id",
      )
      .eq("id", order_id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (orderErr || !order) return json({ error: "Order not found" }, 404);
    if (order.payment_status === "paid" || order.status === "cancelled") {
      return json({ error: "Order is not payable" }, 409);
    }
    if (order.priced_by_server !== true) {
      return json({ error: "Order is not payable", code: "not_server_priced" }, 409);
    }

    const amountCents =
      Math.round(Number(order.subtotal) * 100) +
      Math.round(Number(order.shipping_cost) * 100) +
      Math.round(Number(order.tax) * 100);
    if (!Number.isFinite(amountCents) || amountCents < 50) {
      return json({ error: "Invalid order total" }, 400);
    }
    const currency = String(order.currency || "eur").toLowerCase();

    // 3) Açık intent varsa ve tutar aynıysa onu yeniden kullan
    if (order.payment_intent_id) {
      try {
        const existing = await stripe.paymentIntents.retrieve(order.payment_intent_id);
        if (
          existing.amount === amountCents &&
          existing.currency === currency &&
          !["succeeded", "canceled"].includes(existing.status)
        ) {
          return json({
            client_secret: existing.client_secret,
            payment_intent_id: existing.id,
            amount: amountCents / 100,
          });
        }
      } catch (_) { /* yoksa yenisini aç */ }
    }

    const intent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency,
      automatic_payment_methods: { enabled: true },
      metadata: {
        order_id: order.id,
        order_number: order.order_number,
        user_id: order.user_id ?? "",
      },
      description: `2MC Gastro Bestellung ${order.order_number}`,
    });

    await supabase
      .from("gastro_orders")
      .update({ payment_intent_id: intent.id, payment_status: "pending" })
      .eq("id", order.id);

    return json({
      client_secret: intent.client_secret,
      payment_intent_id: intent.id,
      amount: amountCents / 100,
    });
  } catch (err) {
    console.error("[create-payment-intent]", (err as Error).message);
    return json({ error: "Payment could not be started" }, 500);
  }
});
