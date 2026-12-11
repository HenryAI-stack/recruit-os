// src/components/PeopleOsSend.jsx
// Candidate detail → "Hand over to PeopleOS" (status Ausgewählt only). See lib/peopleOs.js.
import { useState } from 'react'
import { useT } from '../lib/i18n.jsx'
import Icon from './Icon.jsx'
import { loadAppSettings } from '../lib/appSettings.js'
import { peopleOsConfig, sendToPeopleOs } from '../lib/peopleOs.js'

export default function PeopleOsSend({ candidate, job, onSent }) {
  const { t, lang } = useT()
  const tp = t.peopleOs
  const [confirming, setConfirming] = useState(false)
  const [step,  setStep]  = useState(null)       // 'read' | 'cv' | 'person' while sending
  const [done,  setDone]  = useState(null)       // success text
  const [error, setError] = useState(null)

  const name = `${candidate.firstName || ''} ${candidate.lastName || ''}`.trim()
  const sent = candidate.peopleOs?.sentAt
  const selected = candidate.status === 'Ausgewählt'
  const busy = !!step

  async function handleSend() {
    setConfirming(false); setError(null); setDone(null); setStep('read')
    try {
      const cfg = peopleOsConfig(await loadAppSettings({ force: true }))
      if (!cfg.secret) { setError(tp.notSetUp); return }
      const r = await sendToPeopleOs({ candidate, job, cfg, onStep: setStep })
      await onSent({ personId: r.personId, sentAt: new Date().toISOString() })
      setDone(r.created ? tp.doneNew(r.cv) : tp.doneUpdate(r.cv))
    } catch (e) {
      console.error('[peopleOs] send failed', e)
      setError(e?.message === 'WRONG_SECRET' ? tp.wrongSecret : e?.message === 'NO_SECRET' ? tp.notSetUp : `${tp.failed} ${e?.message || e}`)
    } finally { setStep(null) }
  }

  const fmt = iso => new Date(iso).toLocaleDateString(lang === 'de' ? 'de-AT' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })

  return (
    <div style={{ marginBottom: 16, background: '#F5FAF7', border: '1px solid #CDEBD9', borderRadius: 10, padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="users" size={14} color="#047857" />
          <span style={{ fontSize: 12, fontWeight: 700, color: '#065F46', textTransform: 'uppercase', letterSpacing: '.05em' }}>{tp.title}</span>
          {sent && (
            <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 100, background: '#ECFDF5', color: '#065F46', fontWeight: 600 }}>
              ✓ {tp.sentAt(fmt(sent))}
            </span>
          )}
        </div>
        {!confirming && (
          <button className="btn btn-sm" onClick={() => { setConfirming(true); setDone(null); setError(null) }} disabled={busy || !selected}
            title={selected ? '' : tp.onlySelected}
            style={{ border: '1px solid #6EE7B7', background: '#fff', color: '#065F46', fontWeight: 600 }}>
            {busy
              ? <><span style={{ width: 7, height: 7, borderRadius: '50%', background: '#10B981', display: 'inline-block', animation: 'pulse 1s ease-in-out infinite' }} />{tp.steps[step]}</>
              : <><Icon name="externalLink" size={13} color="#047857" />{sent ? tp.resend : tp.send}</>}
          </button>
        )}
      </div>
      <p style={{ marginTop: 8, fontSize: 12, color: '#4B5563', lineHeight: 1.6 }}>{tp.intro}</p>
      {!selected && <p style={{ marginTop: 6, fontSize: 11, color: '#B45309' }}>{tp.onlySelected}</p>}
      {confirming && (
        <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '10px 12px', background: '#fff', border: '1px solid #EBEBEA', borderRadius: 8 }}>
          <span style={{ flex: 1, minWidth: 200, fontSize: 12.5, color: '#1A1A1A' }}>{sent ? tp.confirmUpdate(name) : tp.confirm(name)}</span>
          <button className="btn btn-sm" onClick={() => setConfirming(false)}>{t.common.cancel}</button>
          <button className="btn btn-sm btn-primary" onClick={handleSend}>{tp.go}</button>
        </div>
      )}
      {done  && <p style={{ marginTop: 8, fontSize: 12, color: '#047857', fontWeight: 600 }}>✓ {done}</p>}
      {error && <p style={{ marginTop: 8, fontSize: 12, color: '#EF4444' }}>{error}</p>}
    </div>
  )
}
