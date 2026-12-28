import { useEffect, useRef } from 'react'
import { Trash2 } from 'lucide-react'

interface Props {
  open: boolean
  title: string
  message: string
  subject?: string
  confirmLabel: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** A modal confirmation. The native <dialog> traps focus and closes on Escape. */
export default function ConfirmDialog(props: Props) {
  const { open, title, message, subject, confirmLabel, busy, onConfirm, onCancel } = props
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel()
      }}
      style={{
        border: 'none',
        borderRadius: 12,
        padding: 24,
        width: 'min(440px, calc(100vw - 32px))',
        boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
      }}
    >
      <div style={{ display: 'flex', gap: 16 }}>
        <span
          style={{
            display: 'grid',
            placeItems: 'center',
            width: 40,
            height: 40,
            flexShrink: 0,
            borderRadius: '50%',
            background: '#fdecec',
            color: '#b42318',
          }}
        >
          <Trash2 size={18} />
        </span>
        <div style={{ minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>{title}</h2>
          {subject && (
            <p style={{ margin: '8px 0 0', fontWeight: 600, overflowWrap: 'anywhere' }}>{subject}</p>
          )}
          <p style={{ margin: '8px 0 0', color: '#475467' }}>{message}</p>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 24 }}>
        <button type="button" className="ds-btn" onClick={onCancel} disabled={busy} autoFocus>
          Cancel
        </button>
        <button
          type="button"
          className="ds-btn"
          onClick={onConfirm}
          disabled={busy}
          style={{ background: '#b42318', borderColor: '#b42318', color: '#fff' }}
        >
          {busy ? 'Deleting…' : confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
