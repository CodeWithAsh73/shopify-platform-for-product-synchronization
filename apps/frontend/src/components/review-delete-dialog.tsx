'use client';
import { useEffect, useRef } from 'react';
import { LoaderCircle, Trash2, X } from 'lucide-react';

export function ReviewDeleteDialog({ title, state, busy, error, close, confirm }: {
  title: string; state: string; busy: boolean; error: string | null; close: () => void; confirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="review-delete-dialog" aria-labelledby="delete-review-title"
    aria-describedby="delete-review-description" onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <div className="review-delete-heading">
      <span className="review-delete-icon"><Trash2 size={20} aria-hidden="true" /></span>
      <button type="button" aria-label="Close" disabled={busy} onClick={close}><X size={18} /></button>
    </div>
    <h2 id="delete-review-title">Delete review?</h2>
    <p id="delete-review-description">Remove the {state.toLowerCase()} review for <strong>{title}</strong> from this table.
      {state === 'APPROVED' && ' The approved wording on the listing will stay unchanged.'} An audit record will be retained.</p>
    {error && <p className="review-delete-error" role="alert">{error}</p>}
    <div className="review-delete-footer">
      <button type="button" autoFocus disabled={busy} onClick={close}>Cancel</button>
      <button type="button" className="review-delete-confirm" disabled={busy} onClick={confirm}>
        {busy && <LoaderCircle className="review-spinner" size={16} aria-hidden="true" />}
        {busy ? 'Deleting…' : 'Delete review'}
      </button>
    </div>
  </dialog>;
}
