# 2MC Gastro — proje bağlamı

Endüstriyel mutfak ekipmanları için B2B web uygulaması. Bu dosya hem insan
geliştiriciler hem de otomatik düzeltme ajanı (`docs/fix-agent.md`) içindir.

## Teknoloji
- React 19 + TypeScript + Vite · React Router v7 (SPA)
- Tailwind CSS v4 (oklch renkler — klasik html2canvas patlar, **html2canvas-pro** kullanılır)
- Zustand v5 · Supabase (Postgres + Auth + Storage + Edge Functions, RLS aktif)
- i18next — 15 dil (tr en de fr nl it es pt pl cs ro el sv da hu), `src/i18n/*.json`
- Three.js (imperatif 3B editör) + Konva (2B plan) — `src/modules/three-d-design`
- Deploy: Vercel · prod `www.2mcgastro.de`

## Komutlar
```
npm run dev      # geliştirme sunucusu (port 3000)
npm run lint     # tsc --noEmit  ← tip kapısı
npm run build    # sitemap üret + vite build
npx vitest run   # testler (NOT: 5 dosya/9 test şu an kırık — miras)
```

## Klasör düzeni
- `src/pages/**` → sayfa bileşenleri (rota hedefleri)
- `src/components/**` → paylaşılan bileşenler
- `src/lib/**` → iş mantığı yardımcıları
- `src/stores/**` → Zustand store'ları
- `src/modules/three-d-design/**` → 2B/3B mutfak tasarım aracı
- `supabase/migrations/**` → SQL migration'ları (sıralı numaralı)
- `supabase/functions/**` → Deno edge function'ları

## Rota → dosya haritası
```
/ , /welcome                → src/pages/landing/LandingPage.tsx
/magaza , /urunler          → src/pages/shop/ShopPage.tsx
/login , /forgot-password   → src/pages/auth/LoginPage.tsx
/register                   → src/pages/auth/RegisterPage.tsx
/dashboard                  → src/components/Dashboard.tsx
/design                     → src/components/DesignStudio.tsx
/design/3d                  → src/pages/design/FloorPlan3DPage.tsx
/3d-design                  → src/pages/design/ThreeDDesignPage.tsx (+ src/modules/three-d-design/**)
/bom , /bom/:id             → src/components/BOM.tsx
/katalog                    → src/pages/products/ProductsPage.tsx
/product/:id                → src/pages/product/ProductDetailPage.tsx
/checkout                   → src/pages/checkout/CheckoutPage.tsx
/kitchen-planner            → src/pages/planner/KitchenPlannerPage.tsx
/cart                       → src/components/Cart.tsx
/favorites                  → src/pages/favorites/FavoritesPage.tsx
/orders , /orders/:id       → src/pages/orders/{OrdersPage,OrderDetailPage}.tsx
/teklifler                  → src/pages/projects/QuotesPage.tsx
/projects , /projects/:id   → src/pages/projects/{ProjectListPage,ProjectDetailPage}.tsx
/degisiklikler              → src/pages/changelog/ChangelogPage.tsx
/settings /support /docs /profile /payment /brand /resources
                            → src/pages/{settings,support,docs,profile,payment,brand,resources}/*.tsx
/blog , /blog/:slug         → src/pages/blog/{BlogListPage,BlogPostPage}.tsx
/sektor/** /kategori/** /marka/** → src/pages/pseo/*.tsx
/compare , /compare/:slug   → src/pages/compare/*.tsx
/admin/**                   → src/pages/admin/*.tsx (AdminGuard korumalı)
/admin/error-reports        → src/pages/admin/ErrorReportsPage.tsx (+ errorReports/*)
```

## FİYAT KURALI — ESNETİLEMEZ (2026-12-08)
Ürün verileri ve fiyatları üretici/tedarikçi firmaların **API'lerinden** çekilir.
**API'den gelen fiyat neyse sitede gösterilen, sepete giren ve tahsil edilen fiyat
BİREBİR odur.** Bu konuda çok katı kurallar vardır; istisna yoktur.
- İndirim, zam, oran, yuvarlama, "X % altında" gibi türetilmiş fiyat **yasak**.
- Fiyat elle düzenlenmez; `src/data/products.json` dahil hiçbir yerde API'den farklı
  fiyat tutulmaz. Fiyat güncellemesi yalnız API senkronuyla gelir.
- Yeni bir fiyat gösterim yolu, senkron betiği ya da içe aktarma yazarken fiyatı
  API değerinden **kopyala**, hesaplama.
- Kasa (create_gastro_order) fiyatı sunucuda doğrular; API fiyatıyla eşleşmeyen
  sipariş reddedilir — bu davranış gevşetilmez.
- Şüphede kal: fiyatı değiştirme, kullanıcıya sor.

**Hangi API fiyatı:** Satış fiyatı, **firmanın kendi sitesinde gösterdiği fiyattır**
(kullanıcı kararı, 08.12.2026). Diamond için bu `price.catalog` ("Katalog-Preis",
diamond-eu.com'da doğrulandı). `price.promo` ve `price.display` satış fiyatı DEĞİLDİR.

**08.12.2026 düzeltmesi:** `products.json`'daki 5.361 Diamond ürününün fiyatı
`diamond_products.price_catalog` değerine çekildi (ortalama +%2,5; eskiden site ~%2,4
düşüktü). `scripts/diamond-nightly.mjs` artık oran korumaz, API katalog fiyatını
birebir yazar. CombiSteel (3.561) ve HENDI (3.790) zaten aynıydı.
Açık kalan: (1) Excel'in tarihe çevirdiği 17 Diamond kodu (`1965-03-01 00:00:00` gibi)
API ile eşleştirilemiyor, fiyatları doğrulanamadı; (2) `CGC/BF` için API'de fiyat yok;
(3) `diamond_sync_runs` son kaydı 07.11.2026 — gece senkronu çalışmıyor olabilir,
`diamond_products` o tarihten beri güncellenmemiş olabilir.

## Projeye özgü kurallar — ihlal edilirse regresyon olur
- **Domain: `https://www.2mcgastro.de`.** Tek kaynak `src/lib/seo.ts` → `SITE_URL`.
  `2mcgastro.com` **bize ait değil** (301 → `2mcgastro.eu/password`) — canonical,
  hreflang, og:url, JSON-LD `@id`, robots.txt veya sitemap'te görürsen regresyondur.
  Domain'e dokunan iş 7 dosyayı birlikte günceller: `index.html`,
  `public/robots.txt`, `src/lib/seo.ts`, `scripts/generate-sitemap.mjs`,
  `api/rss.ts`, `api/feed-gmc.ts`, `api/sitemap-products.ts` → sonra `npm run sitemap`
  (sitemap üretilir, elle düzenlenmez).
- Ürün detayı **tek** bileşenden açılır: `src/components/ProductDetailDrawer.tsx`
  (App kökünde global, `openFromItem` ile). Paralel detay görünümü yazma.
- Karşılaştırma paneli global: `src/components/ComparePanel.tsx` — yeni gridlerde
  `equipmentToCompareItem` / `brandToSource` yardımcıları kullanılır.
- Tasarımda ürün silme her yerden silmeli: `src/lib/designDelete.ts` →
  `removeEquipmentEverywhere` (teklif + Ürünler listesi de temizlenir).
- Onay pencereleri `window.confirm` değil `src/components/ConfirmDialog.tsx`.
- 2B/3B aynalama `src/modules/three-d-design/.../renderSpace.ts` üzerinden.
- Kategori menüsü/mağaza tek kaynaktan: `src/lib/categoryTaxonomy.ts`.
- **Zustand v5:** selector her çağrıda yeni dizi/nesne döndürürse sonsuz render
  döngüsü olur — `useMemo` / `useShallow` şart.
- Ekran görüntüsü alan her yerde `html2canvas-pro` (klasik `html2canvas` DEĞİL).
- Marka kırmızısı `#931315`. Mavi `logo-werbung.png` kardeş marka — Gastro
  tekliflerinde kullanılmaz.
- Yeni kullanıcıya görünen metin → **15 dilin tamamına** çeviri gerekir.
- Windows'ta `npm install` rollup hatası verirse `--force` ile kurulur.
- **Domain: `https://www.2mcgastro.de`.** `2mcgastro.com` bize ait DEĞİL (301 ile
  `2mcgastro.eu`'ya gider) — canonical/hreflang/og/JSON-LD/sitemap/robots'ta asla
  kullanılmaz. Tek kaynak `src/lib/seo.ts → SITE_URL`; ayrıca elle senkron tutulan
  yerler: `scripts/generate-sitemap.mjs`, `index.html`, `public/robots.txt`,
  `api/{rss,feed-gmc,sitemap-products}.ts`.
- Ana sayfa kritik yolu ağır: 3B model/`three` chunk'ı **IntersectionObserver ile
  ertelenir** (`LandingPage.tsx` → `planner3dReady` / `inspection3dReady` kalıbı).
  Landing'e koşulsuz `KitchenModelViewer` ekleme.

## Teknik SEO denetimi
`.claude/agents/seo-agent.md` — Unlighthouse ile site geneli Lighthouse taraması,
P0-P3 önceliklendirme, onaylı düzeltme, `--no-cache` ile doğrulama.
Ayrıştırıcı `scripts/seo/rapor-ozet.mjs`, raporlar `docs/seo/`.
AI/LLM görünürlüğü (llms.txt, alıntılanabilirlik) ayrı iştir → `/geo-agent`.

## Shopify ürün senkronu
`.claude/agents/shopify-agent.md` — ürünleri ayrı bir Shopify vitrinine yazar.
Durum `docs/shopify/DURUM.md`'de; ajan her çalıştırmada oradan devam eder.
- Vitrin **ayrı alan adında**: `shop.2mcgastro.de`. `www.2mcgastro.de` Vercel'deki
  uygulamada kalır — Shopify'a yönlendirilirse mevcut site ve SEO kırılır.
- Shopify'a **brüt** fiyat yazılır (net × 1,19); site B2B net gösterir
  (`zzgl. MwSt.`) — iki kanal bilerek farklı rakam gösterir.
- Kaynak Supabase'dir; **Diamond için products.json ile birleştirilir** (Almanca
  metin orada, ağırlık/ölçü Supabase'de).
- Yazma daima `productSet` + sabit `handle` ile → idempotan. Yeni bir yazma yolu
  eklersen bunu koru, yoksa her çalıştırma katalogu kopyalar.
- `npm run shopify:preflight` (denetim, yazmaz) · `npm run shopify:dry` (önizleme).

## Diamond gece senkronu (2026-11-07)
`.github/workflows/diamond-nightly.yml` → her gece 01:17 UTC `scripts/diamond-nightly.mjs`.
- Diamond API (aktif liste) ↔ Supabase `diamond_products` karşılaştırılır; `products.json`'daki
  Diamond ürünlerinde **resim** güncellenir, **fiyat** Diamond API katalog fiyatına
  **birebir** eşitlenir (FİYAT KURALI — oran/indirim yok), listeden çıkanlar **silinir**.
  Yeni Diamond ürünleri siteye **otomatik eklenmez** — rapora "yeni" olarak düşer.
- Silinen ürünün `product_seo.discontinued_at` dolar → `/produkt/{slug}` kategoriye 301.
- Rapor: `diamond_sync_runs` / `diamond_sync_changes` (migration 051) → `/admin/diamond-sync`
  + değişiklik olan gecelerde e-posta (Resend → info@2mcgastro.de).
- `products.json` değişirse Action commit + push eder → Vercel yayınlar.
- Elle: `node scripts/diamond-nightly.mjs --dry` (yazmaz) · Actions → "Run workflow".
- Excel'in tarihe çevirdiği eski kodlar (`1965-03-01 00:00:00` gibi) atlanır.
- Diamond S3'te `+` içeren dosya adları 403 verir → o görseller seçilmez.
- Eski Vercel cron `/api/sync-diamond` kapatıldı (çalışmıyordu; `sync_logs` tablosu yok).

## Hata Merkezi (otomatik triyaj + düzeltme)
`/admin/error-reports` — dört sekme: Bildirimler, Sistem Logları, İşlem Geçmişi,
Otomasyon, Ajan.

Zincir: hata oluşur → `error_logs`/`error_reports` → pg_net trigger →
`error-webhook` → Claude Haiku açıklamayı detaylandırır + düzeltme prompt'u
üretir → (opsiyonel) saatlik bulut ajanı prompt'u alıp `src/` altında düzeltir →
`main`'e commit → canlıya çıkar → `/degisiklikler` sayfasında yayınlanır +
bildirene e-posta gider.

- Ham kullanıcı metni `description` sütununda **asla ezilmez**;
  AI'ın detaylandırdığı hali `description_ai`'ye yazılır.
- Ajan tek yayıncı değil: panelden elle **Çözüldü** denince de kayıt
  `/degisiklikler`'de yayınlanır (`publish_manual_resolution`, migration 043) —
  "Yeniden Aç" girdiyi gizler. Yeni bir "çözüldü" yolu eklersen bu RPC'yi çağır.
- Ajan sözleşmesi ve kuralları: **`docs/fix-agent.md`**

## SEO mimarisi (Almanca-önce, 2026-09-06)
- **Kök URL'ler Almanca**, diğer 14 dil `/xx/…` önekli, aynı slug'lar (`src/lib/locales.ts` tek kaynak;
  `INDEXABLE_LOCALES` = de + tr). hreflang **path tabanlı**, asla `?lang=`.
- **Googlebot HTML'i sunucu üretir:** `src/seo/` (routes → model → render) → build'de
  `scripts/seo/prerender.ts` (statik `dist/*.html`) + istek anında `api/render.ts` (ürünler,
  sayfalama, 404/301). Kullanıcı ve bot aynı HTML'i alır. `index.html` `<!--seo:head-->` /
  `<!--seo:body-->` işaretçileri taşır — elle canonical/JSON-LD **ekleme**.
- İçerik tek kaynak: `src/content/seo/{categoryTree,brands,branchen,staedte}.de.ts`;
  React sayfaları `src/pages/seo/*` aynı builder'ları (`src/seo/model/pages.ts`) kullanır.
- Ürün SEO verisi: Supabase `product_seo` (migration 045) ← `npm run seo:products`
  (products.json sınıflandırması + kaynak tablolar). Ürün URL'si `/produkt/{slug}`; eski
  `/product/:id` 301. Diamond Almanca adlar products.json'dan (Supabase İngilizce senkron).
- Sınıflandırma çekirdeği i18n'siz: `src/lib/categoryTaxonomy.core.ts` (Node + renderer);
  UI `categoryTaxonomy.ts` üzerinden okur (etiketler i18n). Kural değişmedi: tek kaynak.
- Sitemap: `api/sitemap.ts` (index + pages/ratgeber/tr + marka bazlı ürünler); statik
  kısımlar build'de `dist/`e yazılır. `public/sitemap.xml` **artık yok** (gitignore).
- Yönlendirmeler: `vercel.json` `redirects` (eski TR yollar → DE) — yeni bir eski yol
  eklerken oraya da ekle; `cleanUrls:true, trailingSlash:false`.
- NAP tek kaynak `src/lib/companyInfo.ts` (2MC Gastro, info@2mcgastro.de);
  `seo.ts` oradan okur. **Sahte aggregateRating yasak** — yalnız gerçek yorum sayısı varsa.
- Ürün detay tek bileşen kuralı korunur: `ProductDetailBody`/`ProductDetailActions`
  (`ProductDetailDrawer.tsx`) hem drawer hem `/produkt` sayfasında.
- Ratgeber: `src/content/ratgeber/*.md` → `npm run seo:ratgeber` → `index.generated.json`;
  `status: published` için description/image/≥1 source/≥2 relatedCategories/≥600 kelime şart.
- Tip kontrolü: `npm run lint` (app) + `npm run lint:seo` (api/, scripts/seo, src/seo).
- İnceleme/onay listesi: `docs/seo/inceleme-listesi.md`.
