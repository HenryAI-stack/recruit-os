// src/components/DecisionNotesModal.jsx
// Dialog for the comments about the decision on a candidate (candidate.decisionNotes).
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon.jsx'
import { useT } from '../lib/i18n.jsx'

/** `onSave(text)` must reject when saving fails: the dialog then stays open with the text. */
export default function DecisionNotesModal({ name, initial = '', onSave, onClose }) {
  const { t } = useT()
  const tca = t.candidates
  // Text when the dialog opened. `initial` itself already changes when a save starts (the app
  // updates its state before the upload), which would block a retry after a failed save.
  const [opened]            = useState(initial)
  const [text,   setText]   = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error,  setError]  = useState(null)
  const areaRef = useRef()

  // Cursor at the end of the existing text
  useEffect(() => {
    const el = areaRef.current
    el.focus(); el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // Escape / click outside only close while nothing was changed, so no text is lost by accident
  const dismiss = () => { if (!saving && text === opened) onClose() }

  async function save() {
    if (saving) return
    setSaving(true); setError(null)
    try {
      await onSave(text.trim())
      onClose()
    } catch (e) {
      console.error('Decision notes save error:', e)
      setError(`${tca.decisionNotesError}: ${e.message}`)
      setSaving(false)
    }
  }

  return createPortal(
    <div className="modal-overlay" onMouseDown={e => e.target === e.currentTarget && dismiss()}
      onKeyDown={e => e.key === 'Escape' && dismiss()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="decision-notes-title">
        <h2 id="decision-notes-title">{tca.decisionNotes}</h2>
        <p style={{ fontSize:12, color:'#888', margin:'4px 0 14px' }}>{name}</p>
        <div className="field">
          <textarea ref={areaRef} value={text} onChange={e => setText(e.target.value)} disabled={saving}
            aria-labelledby="decision-notes-title" placeholder={tca.decisionNotesPlaceholder} style={{ minHeight:180 }} />
        </div>
        {error && <p role="alert" style={{ fontSize:12, color:'#EF4444', marginBottom:10 }}>{error}</p>}
        <div style={{ display:'flex', gap:8, justifyContent:'flex-end' }}>
          <button className="btn btn-sm" onClick={onClose} disabled={saving}>{t.common.cancel}</button>
          <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || text.trim() === opened}>
            <Icon name="save" size={13} color="#fff" />{t.common.save}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
