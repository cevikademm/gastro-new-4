-- 053_server_priced_orders.sql — sipariş tutarı sunucuda hesaplanır (2026-12-08)
-- =====================================================================
-- Sorun: gastro_orders.total_price'ı tarayıcı yazıyordu; müşteri tutarı
-- düşürebiliyordu ve Stripe yalnız net ürün tutarını çekiyordu (KDV + kargo
-- tahsil edilmiyordu).
--
-- Çözüm:
--   * site_prices      → sitede gösterilen fiyatların (products.json) sunucu kopyası
--   * create_gastro_order() RPC → fiyatı sunucuda doğrular, kargo + %19 KDV'yi
--     hesaplar, siparişi yazar. Ödeme yalnız bu yolla oluşan siparişe açılır
--     (priced_by_server = true).
--   * app_settings.sales_enabled 'true' değilse sipariş de oluşturulmaz.
--
-- Uygulama kuralı korunur: total_price = NET ürün toplamı (KDV ve kargo ayrı
-- sütunlarda). Tahsil edilen tutar = subtotal + shipping_cost + tax.

begin;

-- 1) Sütunlar ---------------------------------------------------------
alter table public.gastro_orders
  add column if not exists priced_by_server boolean not null default false,
  add column if not exists shipping_method  text,
  add column if not exists paid_at          timestamptz;

-- 2) Site fiyatlarının sunucu kopyası ---------------------------------
create table if not exists public.site_prices (
  product_id text primary key,
  price      numeric(12,2) not null check (price > 0),
  updated_at timestamptz not null default now()
);
alter table public.site_prices enable row level security;
-- Politika yok: yalnız service_role ve SECURITY DEFINER fonksiyonlar okur/yazar.
revoke all on public.site_prices from anon, authenticated;

-- 3) Satış şalteri -----------------------------------------------------
insert into public.app_settings(key, value) values ('sales_enabled', 'false')
on conflict (key) do nothing;

-- 4) Sipariş oluşturma (tek yol) --------------------------------------
create or replace function public.create_gastro_order(
  p_items            jsonb,
  p_shipping_method  text,
  p_shipping_address jsonb,
  p_notes            text default ''
) returns public.gastro_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_item      jsonb;
  v_id        text;
  v_qty       integer;
  v_client    numeric;
  v_price     numeric;
  v_items     jsonb := '[]'::jsonb;
  v_subtotal  numeric := 0;
  v_count     integer := 0;
  v_ship      numeric;
  v_tax       numeric;
  v_addr      jsonb;
  v_order     public.gastro_orders;
  v_key       text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if coalesce((select lower(trim(value)) from public.app_settings where key = 'sales_enabled'), 'false') <> 'true' then
    raise exception 'sales_paused' using errcode = 'P0001';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 200 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_id := nullif(trim(v_item->>'product_id'), '');
    if v_id is null or length(v_id) > 120 then
      raise exception 'invalid_items' using errcode = '22023';
    end if;
    begin
      v_qty    := (v_item->>'quantity')::integer;
      v_client := (v_item->>'price')::numeric;
    exception when others then
      raise exception 'invalid_items' using errcode = '22023';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 9999 or v_client is null or v_client <= 0 then
      raise exception 'invalid_items' using errcode = '22023';
    end if;

    -- Sitede bu ürün için yayınlanan fiyatlardan biri olmalı.
    select c.price into v_price
    from (
      select sp.price from public.site_prices sp where sp.product_id = v_id
      union
      select ps.price_net from public.product_seo ps
       where (ps.source = 'diamond' and ps.source_id = v_id)
          or (ps.source <> 'diamond' and ps.source || '-' || ps.source_id = v_id)
      union
      select ap.price from public.all_products ap
       where ap.id::text = v_id or ap.source || '-' || ap.id::text = v_id
    ) c
    where c.price is not null and c.price > 0 and abs(c.price - v_client) < 0.005
    limit 1;

    if v_price is null then
      raise exception 'price_mismatch:%', v_id using errcode = 'P0001';
    end if;
    v_price := round(v_price, 2);

    v_items := v_items || jsonb_build_object(
      'product_id', v_id,
      'name',       left(coalesce(v_item->>'name', ''), 300),
      'quantity',   v_qty,
      'price',      v_price,
      'image',      left(coalesce(v_item->>'image', ''), 1000),
      'category',   left(coalesce(v_item->>'category', ''), 120),
      'brand',      left(coalesce(v_item->>'brand', ''), 120)
    );
    v_subtotal := v_subtotal + v_price * v_qty;
    v_count    := v_count + v_qty;
  end loop;

  v_ship := case p_shipping_method
    when 'standard' then 0
    when 'express'  then 49
    when 'pallet'   then 199
    else null end;
  if v_ship is null then
    raise exception 'invalid_shipping' using errcode = '22023';
  end if;

  -- Adres: yalnız bilinen alanlar, uzunluk sınırıyla.
  if p_shipping_address is null or jsonb_typeof(p_shipping_address) <> 'object' then
    raise exception 'invalid_address' using errcode = '22023';
  end if;
  v_addr := '{}'::jsonb;
  foreach v_key in array array['firstName','lastName','company','email','phone','address','postal','city','country'] loop
    v_addr := v_addr || jsonb_build_object(v_key, left(trim(coalesce(p_shipping_address->>v_key, '')), 200));
  end loop;
  foreach v_key in array array['firstName','lastName','phone','address','postal','city','country'] loop
    if v_addr->>v_key = '' then
      raise exception 'invalid_address' using errcode = '22023';
    end if;
  end loop;

  v_subtotal := round(v_subtotal, 2);
  v_tax      := round((v_subtotal + v_ship) * 0.19, 2);   -- %19 MwSt. (kargo dahil matrah)

  insert into public.gastro_orders (
    user_id, order_number, status, items, total_price, total_items, notes,
    shipping_address, subtotal, tax, shipping_cost, shipping_method,
    shipping_address_json, currency, payment_status, priced_by_server
  ) values (
    v_uid,
    'ORD-' || to_char(now() at time zone 'Europe/Berlin', 'YYYYMMDD') || '-' ||
      lpad((floor(random() * 1000000))::int::text, 6, '0'),
    'pending', v_items, v_subtotal, v_count, left(coalesce(p_notes, ''), 2000),
    concat_ws(', ', v_addr->>'address', (v_addr->>'postal') || ' ' || (v_addr->>'city'), v_addr->>'country'),
    v_subtotal, v_tax, v_ship, p_shipping_method,
    v_addr, 'EUR', 'pending', true
  )
  returning * into v_order;

  insert into public.gastro_order_events(order_id, event_type, new_value)
  values (v_order.id, 'created', 'pending');

  return v_order;
end $$;

revoke all on function public.create_gastro_order(jsonb, text, jsonb, text) from public, anon;
grant execute on function public.create_gastro_order(jsonb, text, jsonb, text) to authenticated;

-- 5) Koruma tetikleyicisi: doğrudan INSERT ödenebilir sipariş üretemez --
create or replace function public.gastro_orders_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status            := 'pending';
    new.payment_status    := 'pending';
    new.payment_intent_id := null;
    new.payment_method    := null;
    new.paid_at           := null;
    new.tracking_number   := null;
    new.tracking_carrier  := null;
    -- Tutarı sunucu doğrulamadı → bu siparişe ödeme açılmaz.
    new.priced_by_server  := false;
    new.subtotal          := 0;
    new.tax               := 0;
    new.shipping_cost     := 0;
    return new;
  end if;
  if new.payment_status    is distinct from old.payment_status
  or new.payment_intent_id is distinct from old.payment_intent_id
  or new.payment_method    is distinct from old.payment_method
  or new.paid_at           is distinct from old.paid_at
  or new.tracking_number   is distinct from old.tracking_number
  or new.tracking_carrier  is distinct from old.tracking_carrier
  or new.user_id           is distinct from old.user_id
  or new.order_number      is distinct from old.order_number
  or new.total_price       is distinct from old.total_price
  or new.subtotal          is distinct from old.subtotal
  or new.tax               is distinct from old.tax
  or new.shipping_cost     is distinct from old.shipping_cost
  or new.shipping_method   is distinct from old.shipping_method
  or new.shipping_address_json is distinct from old.shipping_address_json
  or new.priced_by_server  is distinct from old.priced_by_server
  or new.items             is distinct from old.items
  or new.currency          is distinct from old.currency then
    raise exception 'Bu sipariş alanı müşteri tarafından değiştirilemez.' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if not (new.status = 'cancelled' and old.status = 'pending' and old.payment_status in ('pending', 'failed')) then
      raise exception 'Sipariş durumu müşteri tarafından değiştirilemez.' using errcode = '42501';
    end if;
  end if;
  new.id         := old.id;
  new.created_at := old.created_at;
  return new;
end $$;

commit;
