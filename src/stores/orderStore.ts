import { create } from 'zustand';
import { supabase } from '../lib/supabase';
import { sendOrderWhatsapp } from '../lib/orderWhatsapp';

export interface OrderItem {
  product_id: string;
  name: string;
  quantity: number;
  price: number;
  image: string;
  category: string;
  brand?: string;
}

export interface Order {
  id: string;
  user_id: string;
  order_number: string;
  status: 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';
  items: OrderItem[];
  total_price: number;
  total_items: number;
  notes: string;
  shipping_address: string;
  created_at: string;
  updated_at: string;
  /** Sunucunun hesapladığı tutarlar (053 migration). Eski siparişlerde yok/0. */
  subtotal?: number | null;
  tax?: number | null;
  shipping_cost?: number | null;
  shipping_method?: string | null;
  priced_by_server?: boolean | null;
  payment_status?: string | null;
  payment_method?: string | null;
}

/** Kasadan gelen teslimat bilgisi — create_gastro_order RPC'sine gider. */
export interface CheckoutAddress {
  firstName: string;
  lastName: string;
  company?: string;
  email?: string;
  phone: string;
  address: string;
  postal: string;
  city: string;
  country: string;
}

export type CheckoutOrderError = 'sales_paused' | 'price_mismatch' | 'invoice_not_allowed' | 'not_authenticated' | 'invalid' | 'unknown';

/** 'stripe' = çevrim içi ödeme · 'invoice' = Kauf auf Rechnung (yalnız onaylı işletme hesapları). */
export type CheckoutPaymentMethod = 'stripe' | 'invoice';

/**
 * Siparişin gösterilecek tutarları. Sunucu fiyatladıysa saklanan değerler,
 * eski siparişlerde uygulama kuralı (total_price = net, %19 KDV, kargo yok).
 */
export function orderTotals(o: Pick<Order, 'total_price' | 'subtotal' | 'tax' | 'shipping_cost' | 'priced_by_server'>): {
  net: number; shipping: number; tax: number; gross: number;
} {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (o.priced_by_server) {
    const net = Number(o.subtotal ?? o.total_price) || 0;
    const shipping = Number(o.shipping_cost) || 0;
    const tax = Number(o.tax) || 0;
    return { net, shipping, tax, gross: r2(net + shipping + tax) };
  }
  const net = Number(o.total_price) || 0;
  const tax = r2(net * 0.19);
  return { net, shipping: 0, tax, gross: r2(net + tax) };
}

interface OrderState {
  orders: Order[];
  loading: boolean;
  error: string | null;
  fetchOrders: () => Promise<void>;
  createOrder: (items: OrderItem[], totalPrice: number, totalItems: number, notes?: string) => Promise<Order | null>;
  /**
   * Kasa siparişi — tutarı SUNUCU hesaplar (fiyat doğrulama + kargo + %19 KDV).
   * Ödeme yalnız bu yolla oluşan siparişe açılır. Hata kodu `errorCode`'da döner.
   */
  createCheckoutOrder: (
    items: OrderItem[], shippingMethod: string, address: CheckoutAddress, notes?: string,
    paymentMethod?: CheckoutPaymentMethod,
  ) => Promise<{ order: Order | null; errorCode?: CheckoutOrderError }>;
  deleteOrder: (id: string) => Promise<boolean>;
  getOrderById: (id: string) => Order | undefined;
  /** Oturum kapanınca çağrılır — paylaşılan cihazda başka kullanıcının
   *  siparişleri görünmesin diye yerel listeyi temizler. */
  reset: () => void;
}

function getUserId(): string | null {
  try {
    const raw = localStorage.getItem('2mc-gastro-auth');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.state?.user?.id || null;
  } catch { return null; }
}

function getUserInfo(): { fullName: string; company: string; email: string } {
  try {
    const raw = localStorage.getItem('2mc-gastro-auth');
    if (!raw) return { fullName: '', company: '', email: '' };
    const parsed = JSON.parse(raw);
    const user = parsed?.state?.user;
    return {
      fullName: user?.fullName || '',
      company: user?.company || '',
      email: user?.email || '',
    };
  } catch { return { fullName: '', company: '', email: '' }; }
}

function generateOrderNumber(): string {
  const now = new Date();
  const date = now.toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(Math.random() * 900 + 100);
  return `ORD-${date}-${rand}`;
}

// NOT: Sipariş listesi KALICI (persist) DEĞİLDİR. OrdersPage her açılışta
// fetchOrders() ile RLS-filtreli sunucu verisini çeker. Böylece paylaşılan
// cihazda önceki kullanıcının siparişleri localStorage'da sızmaz.
export const useOrderStore = create<OrderState>()(
    (set, get) => ({
      orders: [],
      loading: false,
      error: null,

      fetchOrders: async () => {
        const userId = getUserId();
        if (!supabase || !userId) return;
        set({ loading: true, error: null });
        try {
          const { data, error } = await supabase
            .from('gastro_orders')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });
          if (error) throw error;
          if (data) set({ orders: data as Order[] });
        } catch (err: any) {
          console.warn('fetchOrders error (table may not exist yet):', err?.message);
        }
        set({ loading: false });
      },

      createOrder: async (items, totalPrice, totalItems, notes = '') => {
        const userId = getUserId();
        if (!userId) {
          set({ error: 'Sipariş vermek için giriş yapmalısınız.' });
          return null;
        }

        const now = new Date().toISOString();
        const orderBase = {
          user_id: userId,
          order_number: generateOrderNumber(),
          status: 'pending' as const,
          items,
          total_price: totalPrice,
          total_items: totalItems,
          notes,
          shipping_address: '',
          created_at: now,
          updated_at: now,
        };

        // Supabase yapılandırılmışsa: sipariş MUTLAKA DB'ye yazılmalı.
        // Aksi halde yalnız tarayıcıda kalan "hayalet" sipariş admin panelinde
        // asla görünmez. Bu yüzden insert başarısızsa hata verip null döneriz;
        // sahte yerel sipariş ÜRETMEYİZ.
        if (supabase) {
          try {
            const { data, error } = await supabase
              .from('gastro_orders')
              .insert(orderBase)
              .select()
              .single();

            if (!error && data) {
              // Log event
              try {
                await supabase.from('gastro_order_events').insert({
                  order_id: data.id,
                  event_type: 'created',
                  new_value: 'pending',
                });
              } catch { /* ignore */ }

              const order = data as Order;
              set((state) => ({ orders: [order, ...state.orders], error: null }));
              // Ekibe WhatsApp bildirimi (fire-and-forget) — siparişi ASLA bloke etmez.
              try { void sendOrderWhatsapp(order); } catch { /* bildirim hatası yutulur */ }
              return order;
            }
            console.warn('Supabase order insert failed:', error?.message);
          } catch (err) {
            console.warn('Supabase order insert error:', err);
          }
          // DB'ye yazılamadı → siparişi kaybetme, kullanıcıya net hata göster.
          set({ error: 'Sipariş kaydedilemedi, lütfen tekrar deneyin.' });
          return null;
        }

        // Supabase hiç yapılandırılmamışsa (yalnız dev): yerel sipariş.
        const localOrder: Order = {
          ...orderBase,
          id: crypto.randomUUID(),
        };
        set((state) => ({ orders: [localOrder, ...state.orders], error: null }));
        try { void sendOrderWhatsapp(localOrder); } catch { /* bildirim hatası yutulur */ }
        return localOrder;
      },

      createCheckoutOrder: async (items, shippingMethod, address, notes = '', paymentMethod = 'stripe') => {
        if (!supabase) return { order: null, errorCode: 'unknown' };
        try {
          const { data, error } = await supabase.rpc('create_gastro_order', {
            p_items: items.map((i) => ({
              product_id: i.product_id,
              name: i.name,
              quantity: i.quantity,
              price: i.price,
              image: i.image || '',
              category: i.category || '',
              brand: i.brand || '',
            })),
            p_shipping_method: shippingMethod,
            p_shipping_address: address,
            p_notes: notes,
            p_payment_method: paymentMethod,
          });
          if (error || !data) {
            const msg = error?.message || '';
            const errorCode: CheckoutOrderError =
              msg.includes('sales_paused') ? 'sales_paused'
              : msg.includes('price_mismatch') ? 'price_mismatch'
              : msg.includes('invoice_not_allowed') ? 'invoice_not_allowed'
              : msg.includes('not_authenticated') ? 'not_authenticated'
              : msg.includes('invalid_') ? 'invalid'
              : 'unknown';
            console.warn('create_gastro_order failed:', msg);
            return { order: null, errorCode };
          }
          const order = data as Order;
          set((state) => ({ orders: [order, ...state.orders], error: null }));
          // Ekibe WhatsApp bildirimi (fire-and-forget) — siparişi ASLA bloke etmez.
          try { void sendOrderWhatsapp(order); } catch { /* bildirim hatası yutulur */ }
          return { order };
        } catch (err) {
          console.warn('create_gastro_order error:', err);
          return { order: null, errorCode: 'unknown' };
        }
      },

      deleteOrder: async (id) => {
        // Optimistik: önce yerel listeden çıkar (UI anında güncellensin).
        const prev = get().orders;
        set({ orders: prev.filter((o) => o.id !== id), error: null });

        const userId = getUserId();
        if (supabase && userId) {
          try {
            // Önce siparişe bağlı olayları sil (FK kısıtı varsa engel olmasın).
            try { await supabase.from('gastro_order_events').delete().eq('order_id', id); } catch { /* ignore */ }
            const { error } = await supabase
              .from('gastro_orders')
              .delete()
              .eq('id', id)
              .eq('user_id', userId); // yalnızca kendi siparişini silebilsin
            if (error) throw error;
          } catch (err: any) {
            // Supabase silme başarısızsa yerel değişikliği geri al ve hata bildir.
            console.warn('deleteOrder error:', err?.message);
            set({ orders: prev, error: 'Sipariş silinemedi. Lütfen tekrar deneyin.' });
            return false;
          }
        }
        return true;
      },

      getOrderById: (id) => get().orders.find((o) => o.id === id),

      reset: () => {
        // Eski persist sürümünden kalmış olabilecek yerel önbelleği de temizle.
        try { localStorage.removeItem('2mc-orders'); } catch { /* ignore */ }
        set({ orders: [], error: null });
      },
    })
);

// Export user info helper for OrdersPage
export { getUserInfo };
