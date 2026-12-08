import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import {
  Package, Search, Filter, CheckCircle, Clock, Truck, XCircle,
  Box, StickyNote, ChevronDown, X, Loader2, MessageCircle, FileText, Check,
} from 'lucide-react';
import { useAdminStore, type AdminOrder, type AdminOrderStatus } from '../../stores/adminStore';
import { orderTotals } from '../../stores/orderStore';
import ConfirmDialog from '../../components/ConfirmDialog';
import { sendOrderWhatsapp } from '../../lib/orderWhatsapp';
import { downloadOrderPdf } from '../../lib/orderPdf';

const STATUS_FLOW: AdminOrderStatus[] = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'];

const STATUS_META: Record<AdminOrderStatus, { icon: any; cls: string }> = {
  pending:   { icon: Clock,       cls: 'bg-warning-container text-on-warning-container border-warning/20' },
  confirmed: { icon: CheckCircle, cls: 'bg-info-container text-on-info-container border-info/20' },
  shipped:   { icon: Truck,       cls: 'bg-primary-fixed text-primary border-primary/20' },
  delivered: { icon: Box,         cls: 'bg-success-container text-on-success-container border-success/20' },
  cancelled: { icon: XCircle,     cls: 'bg-error-container text-error border-error/20' },
};

// STATUS_META is module-level; resolve human labels via i18n at use time (keys stay stable).
const statusLabel = (s: AdminOrderStatus) => i18n.t(`orders.status.${s}`);

function fmtMoney(n: number) {
  return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n || 0);
}

/** Ödeme durumu rozeti — ödenmemiş sipariş kargolanmasın diye listede ve detayda gösterilir. */
const PAY_META: Record<string, { key: string; fallback: string; cls: string }> = {
  paid:               { key: 'orders.pay.paid',       fallback: 'Ödendi',          cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  processing:         { key: 'orders.pay.processing', fallback: 'Ödeme işleniyor', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  failed:             { key: 'orders.pay.failed',     fallback: 'Ödeme başarısız', cls: 'bg-red-50 text-red-700 border-red-200' },
  refunded:           { key: 'orders.pay.refunded',   fallback: 'İade edildi',     cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  partially_refunded: { key: 'orders.pay.refunded',   fallback: 'İade edildi',     cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  pending:            { key: 'orders.pay.pending',    fallback: 'Ödeme bekliyor',  cls: 'bg-amber-50 text-amber-800 border-amber-200' },
};
const payMeta = (s: string | null | undefined) => PAY_META[s || 'pending'] || PAY_META.pending;

function fmtDate(s: string) {
  return new Date(s).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function AdminOrdersPage() {
  const { t } = useTranslation();
  const { orders, ordersLoading, error, fetchAllOrders, updateOrderStatus, addOrderNote, updateOrderTracking, markOrderPaid } = useAdminStore();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AdminOrderStatus>('all');
  const [selected, setSelected] = useState<AdminOrder | null>(null);

  useEffect(() => { fetchAllOrders(); }, [fetchAllOrders]);

  const filtered = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!search) return true;
      const q = search.toLowerCase();
      return (
        o.order_number?.toLowerCase().includes(q) ||
        o.profile?.full_name?.toLowerCase().includes(q) ||
        o.profile?.company?.toLowerCase().includes(q) ||
        o.profile?.email?.toLowerCase().includes(q)
      );
    });
  }, [orders, search, statusFilter]);

  const stats = useMemo(() => {
    const by: Record<string, number> = { all: orders.length };
    for (const s of STATUS_FLOW) by[s] = 0;
    for (const o of orders) by[o.status] = (by[o.status] || 0) + 1;
    return by;
  }, [orders]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 w-full">
      <header className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-3xl font-black font-headline text-primary tracking-tight flex items-center gap-2">
            <Package size={28} /> {t('orders.adminTitle')}
          </h1>
          <p className="text-on-surface-variant mt-1">{t('orders.adminDesc')}</p>
        </div>
        <button
          onClick={fetchAllOrders}
          className="px-4 py-2 text-sm font-bold rounded-lg border border-outline-variant/20 hover:bg-surface-container-low"
        >
          {t('common.refresh')}
        </button>
      </header>

      {error && (
        <div className="bg-error-container text-error border border-error/20 rounded-xl p-4 text-sm">
          {error}
        </div>
      )}

      {/* Stat chips */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setStatusFilter('all')}
          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
            statusFilter === 'all'
              ? 'bg-primary text-white border-primary'
              : 'bg-surface-container-lowest text-on-surface border-outline-variant/20 hover:bg-surface-container-low'
          }`}
        >
          {t('common.all')} · {stats.all}
        </button>
        {STATUS_FLOW.map((s) => {
          const meta = STATUS_META[s];
          const Icon = meta.icon;
          const active = statusFilter === s;
          return (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors inline-flex items-center gap-1.5 ${
                active ? 'bg-primary text-white border-primary' : `${meta.cls} hover:opacity-80`
              }`}
            >
              <Icon size={13} /> {statusLabel(s)} · {stats[s] || 0}
            </button>
          );
        })}
      </div>

      {/* Search */}
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('orders.adminSearchPlaceholder')}
          className="w-full pl-10 pr-4 py-3 rounded-xl border border-outline-variant/20 bg-surface-container-lowest text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary outline-none"
        />
      </div>

      {/* Orders table */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/10 overflow-hidden">
        {ordersLoading ? (
          <div className="p-12 text-center text-on-surface-variant">
            <Loader2 className="animate-spin mx-auto mb-2" />
            {t('common.loading')}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-on-surface-variant">
            <Filter size={32} className="mx-auto mb-2 opacity-40" />
            {t('orders.noFilterMatch')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-container-low text-left text-xs font-bold uppercase tracking-wider text-on-surface-variant">
                <tr>
                  <th className="px-4 py-3">{t('orders.orderNumber')}</th>
                  <th className="px-4 py-3">{t('orders.customer')}</th>
                  <th className="px-4 py-3">{t('common.status')}</th>
                  <th className="px-4 py-3 text-right">{t('orders.total')}</th>
                  <th className="px-4 py-3">{t('orders.date')}</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/10">
                {filtered.map((o) => {
                  const meta = STATUS_META[o.status];
                  const Icon = meta.icon;
                  return (
                    <tr key={o.id} className="hover:bg-surface-container-low transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-on-surface">{o.order_number}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-on-surface">{o.profile?.full_name || '—'}</div>
                        <div className="text-xs text-on-surface-variant">{o.profile?.company || o.profile?.email || ''}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold border ${meta.cls}`}>
                          <Icon size={12} /> {statusLabel(o.status)}
                        </span>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${payMeta(o.payment_status).cls}`}>
                            {t(payMeta(o.payment_status).key, payMeta(o.payment_status).fallback)}
                          </span>
                          {o.payment_method === 'invoice' && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border bg-slate-100 text-slate-700 border-slate-200">
                              {t('payment.methodInvoice', 'Faturalı satın alma')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-on-surface">{fmtMoney(o.total_price)}</td>
                      <td className="px-4 py-3 text-xs text-on-surface-variant">{fmtDate(o.created_at)}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => setSelected(o)}
                          className="text-primary font-bold text-xs hover:underline"
                        >
                          {t('common.open')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <OrderDetailDrawer
          order={selected}
          onClose={() => setSelected(null)}
          onStatusChange={async (s, note) => {
            await updateOrderStatus(selected.id, s, note);
            setSelected({ ...selected, status: s });
          }}
          onAddNote={async (note) => {
            await addOrderNote(selected.id, note);
            const fresh = useAdminStore.getState().orders.find((x) => x.id === selected.id);
            if (fresh) setSelected(fresh);
          }}
          onSetTracking={async (carrier, number) => {
            await updateOrderTracking(selected.id, carrier, number);
            setSelected({ ...selected, tracking_carrier: carrier, tracking_number: number });
          }}
          onMarkPaid={async () => {
            const ok = await markOrderPaid(selected.id);
            const fresh = useAdminStore.getState().orders.find((x) => x.id === selected.id);
            if (ok && fresh) setSelected(fresh);
          }}
        />
      )}
    </div>
  );
}

function OrderDetailDrawer({
  order, onClose, onStatusChange, onAddNote, onSetTracking, onMarkPaid,
}: {
  order: AdminOrder;
  onClose: () => void;
  onStatusChange: (s: AdminOrderStatus, note?: string) => Promise<void>;
  onAddNote: (note: string) => Promise<void>;
  onSetTracking: (carrier: string, number: string) => Promise<void>;
  onMarkPaid: () => Promise<void>;
}) {
  const [confirmPaid, setConfirmPaid] = useState(false);
  const [markingPaid, setMarkingPaid] = useState(false);
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [carrier, setCarrier] = useState(order.tracking_carrier || '');
  const [trackingNo, setTrackingNo] = useState(order.tracking_number || '');
  const [saving, setSaving] = useState<string | null>(null);
  const [waState, setWaState] = useState<'idle' | 'sending' | 'sent' | 'err'>('idle');
  const [pdfState, setPdfState] = useState<'idle' | 'gen' | 'err'>('idle');

  const handleWa = async () => {
    setWaState('sending');
    const r = await sendOrderWhatsapp(order, { force: true });
    setWaState(r.ok ? 'sent' : 'err');
  };
  const handlePdf = async () => {
    setPdfState('gen');
    try { await downloadOrderPdf(order); setPdfState('idle'); } catch { setPdfState('err'); }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative bg-surface-container-lowest w-full max-w-xl h-full overflow-y-auto shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-surface-container-lowest border-b border-outline-variant/10 p-5 flex items-start justify-between">
          <div>
            <div className="font-mono font-black text-on-surface">{order.order_number}</div>
            <div className="text-xs text-on-surface-variant mt-0.5">{fmtDate(order.created_at)}</div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-surface-container-low">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-6">
          {/* Payment */}
          <section>
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border ${payMeta(order.payment_status).cls}`}>
                {t(payMeta(order.payment_status).key, payMeta(order.payment_status).fallback)}
              </span>
              {order.payment_method && (
                <span className="text-xs text-on-surface-variant">
                  {order.payment_method === 'invoice' ? t('payment.methodInvoice', 'Faturalı satın alma') : order.payment_method}
                </span>
              )}
              {order.paid_at && <span className="text-xs text-on-surface-variant">{fmtDate(order.paid_at)}</span>}
            </div>
            {order.payment_status !== 'paid' && order.status !== 'cancelled' && (
              <div className="mt-2 bg-amber-50 text-amber-800 border border-amber-200 rounded-xl px-3 py-2 text-xs" role="status">
                {t('orders.pay.unpaidWarning', 'Bu siparişin ödemesi alınmadı. Kargolamadan önce ödemeyi kontrol edin.')}
              </div>
            )}
            {order.payment_status !== 'paid' && order.status !== 'cancelled' && (
              <button
                type="button"
                onClick={() => setConfirmPaid(true)}
                disabled={markingPaid}
                className="mt-2 h-9 px-3 rounded-lg border border-emerald-300 text-emerald-700 text-xs font-bold hover:bg-emerald-50 disabled:opacity-50"
              >
                {t('orders.pay.markPaid', 'Ödendi olarak işaretle')}
              </button>
            )}
            <ConfirmDialog
              open={confirmPaid}
              tone="default"
              title={t('orders.pay.markPaid', 'Ödendi olarak işaretle')}
              description={t('orders.pay.markPaidConfirm', 'Bu siparişin ödemesinin hesabınıza ulaştığını onaylıyor musunuz?')}
              confirmLabel={t('orders.pay.markPaid', 'Ödendi olarak işaretle')}
              cancelLabel={t('common.cancel', 'Vazgeç')}
              busy={markingPaid}
              onCancel={() => setConfirmPaid(false)}
              onConfirm={async () => {
                setMarkingPaid(true);
                try { await onMarkPaid(); } finally { setMarkingPaid(false); setConfirmPaid(false); }
              }}
            />
          </section>

          {/* Customer */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant mb-2">{t('orders.customer')}</h3>
            <div className="bg-surface-container-low rounded-xl p-4 space-y-1 text-sm">
              <div className="font-bold text-on-surface">{order.profile?.full_name || '—'}</div>
              {order.profile?.company && <div className="text-on-surface-variant">{order.profile.company}</div>}
              {order.profile?.email && <div className="text-on-surface-variant">{order.profile.email}</div>}
            </div>
          </section>

          {/* Items */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant mb-2">
              {t('orders.itemsHeading', { count: order.total_items })}
            </h3>
            <div className="bg-surface-container-low rounded-xl divide-y divide-outline-variant/10">
              {order.items?.map((it, i) => (
                <div key={i} className="p-3 flex justify-between text-sm">
                  <div className="flex-1 truncate">
                    <div className="font-medium text-on-surface truncate">{it.name}</div>
                    <div className="text-xs text-on-surface-variant">× {it.quantity}</div>
                  </div>
                  <div className="font-bold text-on-surface">{fmtMoney(it.price * it.quantity)}</div>
                </div>
              ))}
              <div className="p-3 flex justify-between text-sm text-on-surface-variant">
                <span>{t('common.subtotal')}</span>
                <span>{fmtMoney(orderTotals(order).net)}</span>
              </div>
              {orderTotals(order).shipping > 0 && (
                <div className="p-3 flex justify-between text-sm text-on-surface-variant">
                  <span>{t('checkout.shippingLabel', 'Kargo')}</span>
                  <span>{fmtMoney(orderTotals(order).shipping)}</span>
                </div>
              )}
              <div className="p-3 flex justify-between text-sm text-on-surface-variant">
                <span>{t('common.vat')} (19%)</span>
                <span>{fmtMoney(orderTotals(order).tax)}</span>
              </div>
              <div className="p-3 flex justify-between font-black text-on-surface">
                <span>{t('common.total')}</span>
                <span>{fmtMoney(orderTotals(order).gross)}</span>
              </div>
            </div>
          </section>

          {/* Bildirim & Belge */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant mb-2">{t('orders.notifyAndDocs')}</h3>
            <div className="flex gap-2">
              <button
                onClick={handleWa}
                disabled={waState === 'sending'}
                className="flex-1 px-3 py-2 rounded-lg bg-emerald-600 text-white font-bold text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {waState === 'sending' ? <Loader2 size={14} className="animate-spin" /> : waState === 'sent' ? <Check size={14} /> : <MessageCircle size={14} />}
                {waState === 'sent' ? t('orders.waSent') : waState === 'err' ? t('orders.waError') : t('orders.waSend')}
              </button>
              <button
                onClick={handlePdf}
                disabled={pdfState === 'gen'}
                className="flex-1 px-3 py-2 rounded-lg border border-outline-variant/30 font-bold text-sm hover:bg-surface-container-high disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {pdfState === 'gen' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
                {pdfState === 'err' ? t('orders.pdfError') : t('orders.pdfDownload')}
              </button>
            </div>
          </section>

          {/* Status change */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant mb-2">{t('orders.changeStatus')}</h3>
            <div className="grid grid-cols-2 gap-2">
              {STATUS_FLOW.map((s) => {
                const meta = STATUS_META[s];
                const Icon = meta.icon;
                const isActive = order.status === s;
                return (
                  <button
                    key={s}
                    disabled={isActive || saving === s}
                    onClick={async () => {
                      setSaving(s);
                      await onStatusChange(s);
                      setSaving(null);
                    }}
                    className={`px-3 py-2.5 rounded-lg text-xs font-bold border inline-flex items-center gap-2 transition-colors ${
                      isActive
                        ? `${meta.cls} opacity-60 cursor-default`
                        : 'bg-surface-container-lowest border-outline-variant/20 hover:bg-surface-container-high'
                    }`}
                  >
                    {saving === s ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
                    {statusLabel(s)}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Tracking */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant mb-2">{t('orders.trackingHeading')}</h3>
            <div className="space-y-2">
              <input
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
                placeholder={t('orders.carrierPlaceholder')}
                className="w-full px-3 py-2 rounded-lg border border-outline-variant/20 bg-surface-container-lowest text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary outline-none"
              />
              <input
                value={trackingNo}
                onChange={(e) => setTrackingNo(e.target.value)}
                placeholder={t('orders.trackingNoPlaceholder')}
                className="w-full px-3 py-2 rounded-lg border border-outline-variant/20 bg-surface-container-lowest text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary outline-none"
              />
              <button
                disabled={!carrier || !trackingNo || saving === 'tracking'}
                onClick={async () => {
                  setSaving('tracking');
                  await onSetTracking(carrier, trackingNo);
                  setSaving(null);
                }}
                className="w-full px-3 py-2 rounded-lg bg-primary text-white font-bold text-sm hover:opacity-90 disabled:opacity-50"
              >
                {saving === 'tracking' ? t('common.saving') : t('orders.saveTracking')}
              </button>
            </div>
          </section>

          {/* Notes */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant mb-2 flex items-center gap-1">
              <StickyNote size={12} /> {t('orders.notesHeading')}
            </h3>
            {order.notes && (
              <div className="bg-surface-container-low rounded-xl p-3 text-sm text-on-surface whitespace-pre-wrap mb-2">
                {order.notes}
              </div>
            )}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder={t('orders.addNotePlaceholder')}
              className="w-full px-3 py-2 rounded-lg border border-outline-variant/20 bg-surface-container-lowest text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary outline-none"
            />
            <button
              disabled={!note.trim() || saving === 'note'}
              onClick={async () => {
                setSaving('note');
                await onAddNote(note.trim());
                setNote('');
                setSaving(null);
              }}
              className="mt-2 px-3 py-2 rounded-lg bg-primary text-white font-bold text-sm hover:opacity-90 disabled:opacity-50"
            >
              {saving === 'note' ? t('orders.addingNote') : t('orders.addNote')}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
