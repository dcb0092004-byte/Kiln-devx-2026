"use client";

import { type ReactNode, useEffect, useRef } from "react";

/**
 * A dialog on the native <dialog> element: focus trap, Escape to close.
 * With Cache Components, a page the user left stays mounted but hidden; its
 * effects are cleaned up, so the cleanup closes the dialog, which would
 * otherwise stay modal and make the next page unclickable.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close?.();
    return () => {
      if (d.open) d.close?.();
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      aria-label={title}
      className="m-auto w-[min(92vw,34rem)] lg:w-[38rem] rounded-2xl border border-line bg-paper p-0 text-ink backdrop:bg-black/60"
    >
      {open && (
        <div className="p-6 sm:p-8 lg:p-5 compact:py-3">
          <h2 className="font-display text-2xl">{title}</h2>
          <div className="mt-5 lg:mt-2">{children}</div>
        </div>
      )}
    </dialog>
  );
}
