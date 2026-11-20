import React, { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function Modal({ title, children, onClose, className }: { className?: string; title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return <dialog className={className} ref={ref} aria-label={title} onCancel={onClose}>
    <div className="modal-head"><h2>{title}</h2><button className="icon" aria-label="关闭" onClick={onClose}><X size={19} aria-hidden="true"/></button></div>
    {children}
  </dialog>;
}
