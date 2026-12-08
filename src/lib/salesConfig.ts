/**
 * salesConfig — online satış ana şalteri (tarayıcı tarafı).
 *
 * false iken: sepetteki "Zur Kasse", kasadaki ödeme butonu ve /payment
 * sayfasındaki satın alma butonu GÖRÜNÜR ama PASİF olur; ödeme başlatılmaz.
 *
 * Sunucu tarafı ayrı ve bağımsızdır: Supabase `app_settings.sales_enabled`
 * 'true' değilse `create-payment-intent` ödeme açmaz. Satışı yeniden açmak
 * için İKİSİ de açılmalıdır (bkz. proje raporu satis/2026-12-08-…).
 */
export const SALES_ENABLED = false;
