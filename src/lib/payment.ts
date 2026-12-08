import { supabase } from "./supabase";

export interface CreatePaymentIntentParams {
  /** Tutar GÖNDERİLMEZ — sunucu siparişten (subtotal + kargo + KDV) hesaplar. */
  order_id: string;
}

export interface CreatePaymentIntentResult {
  client_secret: string;
  payment_intent_id: string;
  /** Stripe'ın çekeceği tutar (EUR) — ödeme butonunda gösterilir. */
  amount?: number;
}

export async function createPaymentIntent(
  params: CreatePaymentIntentParams,
): Promise<CreatePaymentIntentResult> {
  if (!supabase) throw new Error("Supabase client not initialized");

  const { data, error } = await supabase.functions.invoke("create-payment-intent", {
    body: { order_id: params.order_id },
  });

  if (error) throw new Error(error.message);
  if (!data?.client_secret) throw new Error(data?.error || "Missing client_secret");

  return {
    client_secret: data.client_secret,
    payment_intent_id: data.payment_intent_id,
    amount: typeof data.amount === "number" ? data.amount : undefined,
  };
}

/**
 * "Kauf auf Rechnung" siparişinde işletmeye ve müşteriye bilgi e-postası tetikler.
 * Hata siparişi geçersiz kılmaz — sessizce false döner.
 */
export async function notifyInvoiceOrder(orderId: string): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { data, error } = await supabase.functions.invoke("notify-invoice-order", {
      body: { order_id: orderId },
    });
    return !error && !!data?.ok;
  } catch {
    return false;
  }
}
