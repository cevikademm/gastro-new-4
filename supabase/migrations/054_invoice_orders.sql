-- 054_invoice_orders.sql — "Kauf auf Rechnung" kasada (2026-12-08)
-- =====================================================================
-- create_gastro_order() beşinci parametre alır: p_payment_method ('stripe' | 'invoice').
-- 'invoice' yalnız onaylı işletme hesaplarına (profiles.role b2b/admin + approved) açıktır;
-- sipariş payment_method='invoice', payment_status='pending' olarak yazılır, Stripe'a gitmez.
-- Ödeme gelince admin panelinden elle "bezahlt" işaretlenir.
-- Bildirim e-postaları: edge function notify-invoice-order.

begin;

drop function if exists public.create_gastro_order(jsonb, text, jsonb, text);

create or replace function public.create_gastro_order(
  p_items            jsonb,
  p_shipping_method  text,
  p_shipping_address jsonb,
  p_notes            text default '',
  p_payment_method   text default 'stripe'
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
  v_method    text := coalesce(nullif(trim(p_payment_method), ''), 'stripe');
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if coalesce((select lower(trim(value)) from public.app_settings where key = 'sales_enabled'), 'false') <> 'true' then
    raise exception 'sales_paused' using errcode = 'P0001';
  end if;

  if v_method not in ('stripe', 'invoice') then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;

  -- Kauf auf Rechnung: yalnız onaylı işletme hesapları (rol b2b/admin + approved).
  if v_method = 'invoice' and not exists (
    select 1 from public.profiles p
     where p.id = v_uid and p.approved is true and p.role::text in ('b2b', 'admin')
  ) then
    raise exception 'invoice_not_allowed' using errcode = '42501';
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
    shipping_address_json, currency, payment_status, payment_method, priced_by_server
  ) values (
    v_uid,
    'ORD-' || to_char(now() at time zone 'Europe/Berlin', 'YYYYMMDD') || '-' ||
      lpad((floor(random() * 1000000))::int::text, 6, '0'),
    'pending', v_items, v_subtotal, v_count, left(coalesce(p_notes, ''), 2000),
    concat_ws(', ', v_addr->>'address', (v_addr->>'postal') || ' ' || (v_addr->>'city'), v_addr->>'country'),
    v_subtotal, v_tax, v_ship, p_shipping_method,
    v_addr, 'EUR', 'pending',
    case when v_method = 'invoice' then 'invoice' else null end,
    true
  )
  returning * into v_order;

  insert into public.gastro_order_events(order_id, event_type, new_value, note)
  values (v_order.id, 'created', 'pending', case when v_method = 'invoice' then 'Kauf auf Rechnung' else null end);

  return v_order;
end $$;

revoke all on function public.create_gastro_order(jsonb, text, jsonb, text, text) from public, anon;
grant execute on function public.create_gastro_order(jsonb, text, jsonb, text, text) to authenticated;

commit;
