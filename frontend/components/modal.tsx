"use client";

import { type ReactNode, useEffect, useRef } from "react";

/** A dialog on the native <dialog> element: focus trap, Escape to close. */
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
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      aria-label={title}
      className="m-auto w-[min(92vw,34rem)] rounded-2xl border border-line bg-paper p-0 text-ink shadow-2xl backdrop:bg-ink/40 backdrop:backdrop-blur-[2px]"
    >
      {open && (
        <div className="p-6 sm:p-8">
          <h2 className="font-display text-2xl">{title}</h2>
          <div className="mt-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}
