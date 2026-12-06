import { useEffect, useRef } from 'react'
import { useApp } from '../state/AppContext'

/** Modal yes/no question. Cancel has focus first, so Enter never deletes by accident. */
export function ConfirmDialog() {
  const { confirmRequest, answerConfirm } = useApp()
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (confirmRequest) cancelRef.current?.focus()
  }, [confirmRequest])

  if (!confirmRequest) return null
  return (
    <div className="confirm-scrim" onClick={() => answerConfirm(false)}>
      <div
        className="confirm-dialog glass"
        role="alertdialog"
        aria-modal="true"
        aria-label="Please confirm"
        data-escape-local
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            answerConfirm(false)
          }
        }}
      >
        <p>{confirmRequest.message}</p>
        <div className="row-actions">
          <button ref={cancelRef} type="button" onClick={() => answerConfirm(false)}>
            Cancel
          </button>
          <button type="button" className="btn-danger" onClick={() => answerConfirm(true)}>
            {confirmRequest.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
