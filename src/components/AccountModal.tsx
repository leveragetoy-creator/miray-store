import React, { useEffect, useState } from 'react';
import { Download, FileText, LogOut, ShoppingBag, User as UserIcon, X } from 'lucide-react';
import { fetchMyOrders, getOrderContractPdfUrl } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { Order } from '../types/store';
import { formatMoney } from '../utils/cartDeals';

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  onSignOut: () => void;
}

export const AccountModal: React.FC<AccountModalProps> = ({ open, onClose, onSignOut }) => {
  const { user } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    setLoading(true);
    fetchMyOrders()
      .then((res) => setOrders(res.orders))
      .catch(() => setOrders([]))
      .finally(() => setLoading(false));
  }, [open, user]);

  if (!open || !user) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-white/10 bg-[#111114] p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close account modal"
          className="absolute right-4 top-4 rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-3.5 pr-10">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-white">
            <UserIcon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="font-display truncate text-lg font-bold text-white">
              {user.artistName}
            </h3>
            <p className="truncate text-xs text-zinc-400">
              {user.email || user.socialHandle}
              {user.email && user.socialHandle ? ` • ${user.socialHandle}` : ''}
            </p>
          </div>
        </div>

        <div className="mt-6">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="font-mono-tech text-xs tracking-wider text-zinc-400 uppercase">
              Your Orders, Files &amp; Licenses ({orders.length})
            </h4>
          </div>

          {loading ? (
            <p className="py-6 text-center text-xs text-zinc-500">Loading order history...</p>
          ) : orders.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-black/30 p-6 text-center">
              <ShoppingBag className="mx-auto h-6 w-6 text-zinc-500" />
              <p className="mt-2 text-xs text-zinc-400">You have not placed any orders yet.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {orders.map((order) => {
                const isUnlocked = order.status === 'paid' || order.status === 'delivered';
                return (
                  <div
                    key={order.id}
                    className="rounded-2xl border border-white/10 bg-black/35 p-4 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-tech font-bold text-white">
                        #{order.orderCode}
                      </span>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          isUnlocked
                            ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                            : 'border-white/15 bg-white/5 text-zinc-300'
                        }`}
                      >
                        {order.status}
                      </span>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      {order.items.map((it, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-white/10 bg-[#141417] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-white">{it.beatTitle}</p>
                              <p className="text-[11px] text-zinc-400">{it.licenseName}</p>
                            </div>
                            <span className="font-mono-tech font-semibold text-white">
                              {formatMoney(it.price)}
                            </span>
                          </div>

                          {order.type !== 'custom_beat' && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              <a
                                href={getOrderContractPdfUrl(order.id, idx, false)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10"
                              >
                                <FileText className="h-3 w-3" /> License PDF
                              </a>

                              {isUnlocked && it.downloads?.mp3Url && (
                                <a
                                  href={it.downloads.mp3Url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-zinc-200"
                                >
                                  <Download className="h-3 w-3" /> Untagged MP3
                                </a>
                              )}
                              {isUnlocked && it.downloads?.wavUrl && (
                                <a
                                  href={it.downloads.wavUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-zinc-200"
                                >
                                  <Download className="h-3 w-3" /> 24-Bit WAV
                                </a>
                              )}
                              {isUnlocked && it.downloads?.stemsUrl && (
                                <a
                                  href={it.downloads.stemsUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-zinc-200"
                                >
                                  <Download className="h-3 w-3" /> Stems ZIP
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {order.promoCode && order.discount > 0 && (
                      <div className="mt-2 flex justify-between font-mono-tech text-[11px] text-emerald-400">
                        <span>Promo ({order.promoCode})</span>
                        <span>-{formatMoney(order.discount)}</span>
                      </div>
                    )}

                    <div className="mt-3 flex justify-between border-t border-white/10 pt-2 font-mono-tech text-white font-semibold">
                      <span>{order.type === 'custom_beat' ? 'Estimated Budget' : 'Total'}</span>
                      <span>
                        {order.type === 'custom_beat' && order.customBrief?.budget
                          ? order.customBrief.budget
                          : formatMoney(order.total)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-6 border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={() => {
              onSignOut();
              onClose();
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
};
