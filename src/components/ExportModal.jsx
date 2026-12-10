// src/components/ExportModal.jsx
// Per-job "Export for Copilot": Word file with all candidates + every CV (decrypted) uploaded to
// the export target from Settings (OneDrive or a SharePoint site) — see lib/jobExport.js.
import { useState, useEffect } from 'react'
import { useT } from '../lib/i18n.jsx'
import Icon from './Icon.jsx'
import { loadAppSettings } from '../lib/appSettings.js'
import { getGraphToken, getTokenInfo, tokenMinutesLeft, exportTarget } from '../lib/msgraph.js'
import { exportJobToSharePoint, jobFolderName } from '../lib/jobExport.js'

export default function ExportModal({ job, candidates, interviews, onClose, onOpenSettings }) {
  const { t, lang } = useT()
  const tj = t.jobs
  const [settings, setSettings] = useState(null)
  const [loadErr,  setLoadErr]  = useState(null)
  const [running,  setRunning]  = useState(false)
  const [progress, setProgress] = useState(null)
  const [result,   setResult]   = useState(null)
  const [error,    setError]    = useState(null)

  useEffect(() => {
    loadAppSettings().then(setSettings).catch(e => setLoadErr(e?.message || String(e)))
  }, [])

  const jobCands = candidates.filter(c => c.jobId === job.id)
  const cvCount  = jobCands.filter(c => c.hasResume).length
  const target   = settings ? exportTarget(settings) : null
  const token    = settings ? getGraphToken() : ''
  const mins     = token ? tokenMinutesLeft(getTokenInfo(token)) : null
  const expired  = mins !== null && mins <= 0
  const notReady = !token || (target?.kind === 'sharepoint' && !target.siteUrl)
  const where    = target ? [target.kind === 'sharepoint' ? target.siteUrl + (target.library ? ` → ${target.library}` : '') : 'OneDrive', target.folder, jobFolderName(job)].filter(Boolean).join(' / ') : ''

  async function start() {
    setRunning(true); setError(null); setResult(null)
    try {
      setResult(await exportJobToSharePoint({ job, candidates, interviews, sharepoint: target, lang, onProgress: setProgress }))
    } catch (e) {
      console.error('[export]', e)
      setError(e?.message || String(e))
    } finally { setRunning(false); setProgress(null) }
  }

  const step = !progress ? '' : progress.step === 'target' ? tj.exportStepTarget
             : progress.step === 'docx' ? tj.exportStepDocx
             : progress.done < progress.total ? tj.exportStepCv(progress.done, progress.total, progress.name) : ''

  return (
    <div onClick={() => !running && onClose()} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }}>
      <div className="card" onClick={e => e.stopPropagation()} style={{ width: 520, maxWidth: '92vw', padding: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0, flex: 1, fontSize: 15 }}>{tj.exportTitle}: {job.title}</h3>
          <button className="btn btn-ghost" onClick={onClose} disabled={running}><Icon name="x" size={15} /></button>
        </div>
        <p style={{ fontSize: 13, color: '#666', lineHeight: 1.6, margin: '0 0 12px' }}>{tj.exportIntro(jobCands.length, cvCount)}</p>

        {loadErr && <div style={{ fontSize: 12.5, color: '#991B1B', marginBottom: 10 }}>{t.settings.loadFailed} {loadErr}</div>}
        {settings && (
          <div style={{ fontSize: 12.5, color: '#555', background: '#F7F7F5', borderRadius: 8, padding: '8px 10px', marginBottom: 12, wordBreak: 'break-word' }}>
            <strong>{tj.exportTarget}:</strong> {where}
          </div>
        )}
        {settings && (notReady || expired) && (
          <div style={{ fontSize: 12.5, color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '8px 10px', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ flex: 1 }}>{notReady ? tj.exportNeedsSetup : tj.exportTokenExpired}</span>
            <button className="btn btn-sm" onClick={onOpenSettings}>{tj.exportToSettings}</button>
          </div>
        )}

        {running && <div style={{ fontSize: 12.5, color: '#555', marginBottom: 12 }}>{step || '…'}</div>}
        {error && <div style={{ fontSize: 12.5, color: '#991B1B', marginBottom: 12 }}>{tj.exportError} {error}</div>}
        {result && (
          <div style={{ fontSize: 12.5, color: '#065F46', background: '#ECFDF5', borderRadius: 8, padding: '8px 10px', marginBottom: 12 }}>
            <div>{tj.exportDone(result.candidates, result.cvs)}</div>
            {result.failed.length > 0 && (
              <div style={{ color: '#991B1B', marginTop: 6 }}>
                {tj.exportFailedCvs}
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{result.failed.map(f => <li key={f.name}>{f.name}: {f.error}</li>)}</ul>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              {result.folderUrl && <a className="btn btn-sm" href={result.folderUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><Icon name="externalLink" size={13} />{tj.exportOpenFolder}</a>}
              {result.docUrl && <a className="btn btn-sm" href={result.docUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><Icon name="externalLink" size={13} />{tj.exportOpenDoc}</a>}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, fontSize: 11.5, color: '#aaa' }}>{tj.exportReplaceNote}</span>
          <button className="btn btn-sm" onClick={onClose} disabled={running}>{tj.exportClose}</button>
          <button className="btn btn-sm btn-primary" onClick={start} disabled={running || !settings || notReady || expired || !jobCands.length}>
            <Icon name="upload" size={13} />{running ? '…' : tj.exportStart}
          </button>
        </div>
      </div>
    </div>
  )
}
