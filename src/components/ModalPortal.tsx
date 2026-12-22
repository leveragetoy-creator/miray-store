import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import '../commerce.css';

interface ModalPortalProps {
  isOpen: boolean;
  onClose?: () => void;
  zIndexClass?: string;
  children: React.ReactNode;
}

const modalLayers: HTMLDivElement[] = [];
let previousOverflow = '';
const focusable = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Renders modals/drawers in document.body above the sticky audio player (z-50)
 * and mobile fullscreen player (z-[85]), locking background scroll without interrupting audio.
 * Uses a stable ref for onClose so Escape handling never tears down during parent re-renders.
 */
export const ModalPortal: React.FC<ModalPortalProps> = ({
  isOpen,
  onClose,
  zIndexClass = 'z-[120]',
  children,
}) => {
  const host = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const layer = host.current;
    if (!isOpen || !layer) return;
    const previousFocus = document.activeElement;
    if (modalLayers.length === 0) previousOverflow = document.body.style.overflow;
    modalLayers.push(layer);
    document.body.style.overflow = 'hidden';

    const dialog = layer.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    if (dialog && !layer.contains(previousFocus)) {
      dialog.tabIndex = -1;
      dialog.focus({ preventScroll: true });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalLayers[modalLayers.length - 1] !== layer || e.defaultPrevented) return;
      if (e.key === 'Escape' && onCloseRef.current) {
        e.stopImmediatePropagation();
        onCloseRef.current();
      }
      if (e.key !== 'Tab' || !dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(focusable))
        .filter((node) => node.tabIndex >= 0 && node.getClientRects().length > 0);
      const first = controls[0];
      const last = controls[controls.length - 1];
      const active = document.activeElement;
      if (!first || active === dialog || !dialog.contains(active) || active === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const index = modalLayers.indexOf(layer);
      const wasTop = index === modalLayers.length - 1;
      if (index >= 0) modalLayers.splice(index, 1);
      if (!modalLayers.length) document.body.style.overflow = previousOverflow;
      if (dialog && wasTop && previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return createPortal(
    <div ref={host} className={`fixed inset-0 ${zIndexClass} isolate`} data-modal-portal="true">
      {children}
    </div>,
    document.body
  );
};
