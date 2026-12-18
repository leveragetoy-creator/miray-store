import React, { useState } from 'react';
import { Check, Copy, Crown, FileText, Send, ShoppingBag, Sliders, Tag, Trash2 } from 'lucide-react';
import {
  deleteOrder,
  deliverOrder,
  getOrderContractPdfUrl,
  updateOrderStatus,
} from '../../api/client';
import type { Order, OrderStatus, StoreSettings } from '../../types/store';
import { buildOrderSummaryText, formatMoney } from '../../utils/cartDeals';

interface OrdersTabProps {
  orders: Order[];
  settings: StoreSettings;
  onRefresh: () => void;
}

const STATUS_BADGE: Record<OrderStatus, string> = {
  new: 'bg-white/15 text-white border-white/30',
  pending: 'bg-amber-500/20 text-amber-300 border-amber-500/35',
  negotiating: 'bg-zinc-700/40 text-zinc-200 border-zinc-500/40',
  paid: 'bg-[#B9FF38]/20 text-[#B9FF38] border-[#B9FF38]/35',
  delivered: 'bg-sky-500/20 text-sky-300 border-sky-500/35',
  failed: 'bg-rose-500/20 text-rose-300 border-rose-500/35',
  cancelled: 'bg-zinc-700/40 text-zinc-400 border-zinc-600/40',
  refunded: 'bg-purple-500/20 text-purple-300 border-purple-500/35',
};

export const OrdersTab: React.FC<OrdersTabProps> = ({ orders, settings, onRefresh }) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deliveringId, setDeliveringId] = useState<string | null>(null);
  const [deliveryFeedback, setDeliveryFeedback] = useState<Record<string, string>>({});

  const handleStatusChange = async (id: string, status: OrderStatus) => {
    await updateOrderStatus(id, status);
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this order record?')) return;
    await deleteOrder(id);
    onRefresh();
  };

  const handleDeliver = async (order: Order) => {
    if (
      !window.confirm(
        `Mark #${order.orderCode} as Delivered, unlock clean download links in the artist's account, and email files to ${order.email}?`
      )
    ) {
      return;
    }
    setDeliveringId(order.id);
    try {
      const res = await deliverOrder(order.id);
      setDeliveryFeedback((prev) => ({
        ...prev,
        [order.id]: res.emailSent
          ? `Files unlocked & emailed to ${order.email}`
          : res.emailNote || 'Order marked delivered & links unlocked.',
      }));
      onRefresh();
    } catch (err) {
      setDeliveryFeedback((prev) => ({
        ...prev,
        [order.id]: err instanceof Error ? err.message : 'Delivery failed.',
      }));
    } finally {
      setDeliveringId(null);
    }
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
      promoCode: order.promoCode,
      storeName: settings.storeName,
      notes: order.notes,
    });
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(order.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  if (orders.length === 0) {
    return (
      <div className="rounded-3xl border border-white/10 bg-[#101013] p-12 text-center">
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
          className="rounded-2xl border border-white/10 bg-[#101013] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono-tech text-xs font-bold text-white">
                  #{order.orderCode}
                </span>
                {order.type === 'custom_beat' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-[10px] font-bold text-indigo-200 uppercase">
                    <Sliders className="h-3 w-3" /> Custom Beat
                  </span>
                ) : order.type === 'exclusive_offer' ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold text-white uppercase">
                    <Crown className="h-3 w-3" /> Exclusive Offer
                  </span>
                ) : (
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-zinc-300 uppercase">
                    Lease Order
                  </span>
                )}
                {order.promoCode && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono-tech text-[10px] font-bold text-emerald-300 uppercase">
                    <Tag className="h-2.5 w-2.5" /> {order.promoCode} (-{formatMoney(order.discount)})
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

            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-tech text-lg font-bold text-white mr-1">
                {formatMoney(order.total)}
              </span>

              <button
                type="button"
                disabled={deliveringId === order.id}
                onClick={() => handleDeliver(order)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {deliveringId === order.id ? 'Sending...' : 'Deliver Files'}
              </button>

              <select
                value={order.status}
                onChange={(e) => handleStatusChange(order.id, e.target.value as OrderStatus)}
                aria-label="Order status"
                className="rounded-xl border border-white/10 bg-black/50 px-2.5 py-1.5 text-xs text-white outline-none cursor-pointer"
              >
                <option value="new">New</option>
                <option value="pending">Pending</option>
                <option value="negotiating">Negotiating</option>
                <option value="paid">Paid</option>
                <option value="delivered">Delivered</option>
                <option value="failed">Failed</option>
                <option value="cancelled">Cancelled</option>
                <option value="refunded">Refunded</option>
              </select>

              <button
                type="button"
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
                type="button"
                onClick={() => handleDelete(order.id)}
                title="Delete order"
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-rose-400 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {deliveryFeedback[order.id] && (
            <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              {deliveryFeedback[order.id]}
            </div>
          )}

          {/* Custom Beat Brief Details */}
          {order.type === 'custom_beat' && order.customBrief ? (
            <div className="mt-3 space-y-1.5 rounded-xl border border-white/10 bg-black/40 p-3.5 text-xs text-zinc-300">
              <p>
                <span className="text-zinc-500">Style / Vibe:</span>{' '}
                <strong className="text-white">{order.customBrief.style}</strong>
              </p>
              {order.customBrief.bpmMood && (
                <p>
                  <span className="text-zinc-500">BPM / Mood:</span> {order.customBrief.bpmMood}
                </p>
              )}
              <p>
                <span className="text-zinc-500">Budget:</span> {order.customBrief.budget || 'Open'}
                {order.customBrief.deadline ? ` • Timeline: ${order.customBrief.deadline}` : ''}
              </p>
              {order.customBrief.references && (
                <p className="break-all">
                  <span className="text-zinc-500">References:</span> {order.customBrief.references}
                </p>
              )}
            </div>
          ) : (
            /* Items + License PDF */
            <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
              {order.items.map((item, idx) => (
                <div
                  key={idx}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-3 py-1.5 text-xs text-zinc-200"
                >
                  <span>
                    <strong>{item.beatTitle}</strong> • {item.licenseName} ({formatMoney(item.price)})
                  </span>
                  <a
                    href={getOrderContractPdfUrl(order.id, idx, true)}
                    target="_blank"
                    rel="noreferrer"
                    title="Download License Agreement PDF"
                    className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-white/20"
                  >
                    <FileText className="h-3 w-3" /> PDF
                  </a>
                </div>
              ))}
            </div>
          )}

          {order.notes && (
            <p className="mt-2 text-xs text-zinc-400 italic">Note: {order.notes}</p>
          )}
        </div>
      ))}
    </div>
  );
};
