#!/usr/bin/env node
/**
 * sync-site-prices — sitede gösterilen fiyatları (src/data/products.json) Supabase
 * `site_prices` tablosuna yazar.
 *
 * NEDEN: Kasa sipariş tutarını sunucuda hesaplar (create_gastro_order RPC,
 * migration 053). Sunucu, müşterinin gördüğü fiyatı bu tablodan doğrular.
 * Tablo güncel değilse products.json'dan gelen ürünlerde sipariş "fiyat
 * güncellendi" hatasıyla REDDEDİLİR (yanlış tutar çekilmez) — bu yüzden
 * products.json her değiştiğinde çalışmalıdır (.github/workflows/site-prices-sync.yml).
 *
 * Env: SUPABASE_URL (veya VITE_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY
 * Kullanım: node scripts/sync-site-prices.mjs [--dry]
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry');

// .env desteği (yerel çalıştırma) — değerler loglanmaz.
const envFile = join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const products = JSON.parse(readFileSync(join(root, 'src/data/products.json'), 'utf8'));
const rows = [];
const seen = new Set();
for (const p of products) {
  const id = typeof p.id === 'string' ? p.id.trim() : '';
  const price = Math.round(Number(p.price) * 100) / 100;
  if (!id || seen.has(id) || !Number.isFinite(price) || price <= 0) continue;
  seen.add(id);
  rows.push({ product_id: id, price });
}
console.log(`products.json: ${products.length} ürün → ${rows.length} fiyat satırı`);

if (DRY) { console.log('--dry: yazılmadı'); process.exit(0); }
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('❌ SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY tanımlı değil');
  process.exit(1);
}

const headers = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
};
const startedAt = new Date().toISOString();

async function call(path, init) {
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, init);
    if (r.ok) return r;
    const msg = `${init.method} ${path.split('?')[0]} → ${r.status}: ${(await r.text()).slice(0, 300)}`;
    if (attempt >= 3 || r.status < 500) throw new Error(msg);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
}

const CHUNK = 1000;
for (let i = 0; i < rows.length; i += CHUNK) {
  const batch = rows.slice(i, i + CHUNK).map((r) => ({ ...r, updated_at: startedAt }));
  await call('site_prices?on_conflict=product_id', {
    method: 'POST',
    headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(batch),
  });
  console.log(`  yazıldı ${Math.min(i + CHUNK, rows.length)}/${rows.length}`);
}

// products.json'dan çıkan ürünlerin eski fiyatı kalmasın.
await call(`site_prices?updated_at=lt.${encodeURIComponent(startedAt)}`, {
  method: 'DELETE',
  headers: { ...headers, Prefer: 'return=minimal' },
});
console.log('✅ site_prices güncel');
