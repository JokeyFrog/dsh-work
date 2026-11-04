import React, { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={onClose}>
    <div className="modal-head"><h2>{title}</h2><button className="icon" aria-label="关闭" onClick={onClose}><X size={19}/></button></div>
    {children}
  </dialog>;
}
