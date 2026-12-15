import React, { useState } from 'react';
import { Check, Copy, Crown, ShoppingBag, Trash2 } from 'lucide-react';
import { deleteOrder, updateOrderStatus } from '../../api/client';
import type { Order, OrderStatus, StoreSettings } from '../../types/store';
import { buildOrderSummaryText, formatMoney } from '../../utils/cartDeals';

interface OrdersTabProps {
  orders: Order[];
  settings: StoreSettings;
  onRefresh: () => void;
}

const STATUS_BADGE: Record<OrderStatus, string> = {
  new: 'bg-white/15 text-white border-white/30',
  negotiating: 'bg-zinc-700/40 text-zinc-200 border-zinc-500/40',
  paid: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35',
  delivered: 'bg-sky-500/20 text-sky-300 border-sky-500/35',
};

export const OrdersTab: React.FC<OrdersTabProps> = ({ orders, settings, onRefresh }) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleStatusChange = async (id: string, status: OrderStatus) => {
    await updateOrderStatus(id, status);
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this order record?')) return;
    await deleteOrder(id);
    onRefresh();
  };

  const handleCopy = (order: Order) => {
    const text = buildOrderSummaryText({
      orderCode: order.orderCode,
      artistName: order.artistName,
      email: order.email,
      socialHandle: order.socialHandle,
      items: order.items,
      subtotal: order.subtotal,
      discount: order.discount,
      total: order.total,
      storeName: settings.storeName,
      notes: order.notes,
    });
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(order.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  if (orders.length === 0) {
    return (
      <div className="rounded-3xl border border-white/10 bg-[#101015] p-12 text-center">
        <ShoppingBag className="mx-auto h-8 w-8 text-zinc-500" />
        <h3 className="font-display mt-3 text-base font-bold text-white">No Orders Yet</h3>
        <p className="mt-1 text-xs text-zinc-400">
          Incoming lease orders and exclusive offers from artists will appear here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {orders.map((order) => (
        <div
          key={order.id}
          className="rounded-2xl border border-white/10 bg-[#101015] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-tech text-xs font-bold text-white">
                  #{order.orderCode}
                </span>
                {order.type === 'exclusive_offer' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold text-white uppercase">
                    <Crown className="h-3 w-3" /> Exclusive Offer
                  </span>
                ) : (
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-zinc-300 uppercase">
                    Lease Order
                  </span>
                )}
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                    STATUS_BADGE[order.status]
                  }`}
                >
                  {order.status}
                </span>
              </div>

              <h4 className="font-display mt-2 text-base font-bold text-white">
                {order.artistName}{' '}
                <span className="text-xs font-normal text-zinc-400">({order.email})</span>
              </h4>
              <p className="text-xs text-zinc-400 mt-0.5">
                {order.socialHandle ? `Handle: ${order.socialHandle} • ` : ''}
                Channel: {order.contactChannel} •{' '}
                {new Date(order.createdAt).toLocaleString()}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-mono-tech text-lg font-bold text-white mr-2">
                {formatMoney(order.total)}
              </span>

              <select
                value={order.status}
                onChange={(e) => handleStatusChange(order.id, e.target.value as OrderStatus)}
                aria-label="Order status"
                className="rounded-xl border border-white/10 bg-black/50 px-2.5 py-1.5 text-xs text-white outline-none cursor-pointer"
              >
                <option value="new">New</option>
                <option value="negotiating">Negotiating</option>
                <option value="paid">Paid</option>
                <option value="delivered">Delivered</option>
              </select>

              <button
                onClick={() => handleCopy(order)}
                title="Copy order summary"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-300 hover:text-white cursor-pointer"
              >
                {copiedId === order.id ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>

              <button
                onClick={() => handleDelete(order.id)}
                title="Delete order"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Items */}
          <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
            {order.items.map((item, idx) => (
              <span
                key={idx}
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-1 text-xs text-zinc-200"
              >
                <strong>{item.beatTitle}</strong> • {item.licenseName} (
                {item.isFreeBogo ? 'FREE BOGO' : formatMoney(item.price)})
              </span>
            ))}
          </div>

          {order.notes && (
            <p className="mt-2 text-xs text-zinc-400 italic">Note: {order.notes}</p>
          )}
        </div>
      ))}
    </div>
  );
};
