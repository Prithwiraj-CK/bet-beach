import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

export function GameDialog({ title, onClose, children, className = '', closeLabel = 'Close' }: {
  title: string; onClose: () => void; children: ReactNode; className?: string; closeLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={heading} className={'panel game-dialog ' + className}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header><h2 id={heading}>{title}</h2><button type="button" className="btn" onClick={onClose}>{closeLabel}</button></header>
      {children}
    </dialog>
  );
}
