// src/views/SettingsView.jsx
// Settings: live health check of every connected service (as in PeopleOS), the Microsoft Graph
// Explorer token and the SharePoint export target. Token + target are stored encrypted in the
// data repo (lib/appSettings.js).
import { useState, useEffect, useCallback, useRef } from 'react'
import { useT } from '../lib/i18n.jsx'
import Icon from '../components/Icon.jsx'
import { CONNECTIONS, runConnectionCheck } from '../lib/healthChecks.js'
import { loadAppSettings, saveAppSettings } from '../lib/appSettings.js'
import { peopleOsConfig, testPeopleOs, PEOPLE_OS_DEFAULTS } from '../lib/peopleOs.js'
import { normalizeToken, getTokenInfo, tokenHasAnyScope, tokenMinutesLeft, resolveTarget, exportTarget, scopesFor } from '../lib/msgraph.js'

const GRAPH_EXPLORER = 'https://developer.microsoft.com/graph/graph-explorer'
const DOT = { ok: '#10B981', warn: '#F59E0B', error: '#EF4444', off: '#D4D4D0', checking: '#93C5FD' }
const card = { maxWidth: 720, marginBottom: 18 }
const dim  = { fontSize: 13, color: '#777', lineHeight: 1.65, margin: '0 0 12px' }

export default function SettingsView() {
  const { t } = useT()
  const ts = t.settings
  const [settings, setSettings] = useState(null)
  const [loadError, setLoadError] = useState(null)

  useEffect(() => {
    loadAppSettings()
      .then(setSettings)
      .catch(e => { console.error('[settings]', e); setLoadError(e?.message || String(e)); setSettings({}) })
  }, [])

  async function save(patch) {
    const next = await saveAppSettings(patch)
    setSettings(next)
    return next
  }

  return (
    <div>
      <div style={{ marginBottom: 22 }}>
        <h1>{ts.title}</h1>
        <p style={{ fontSize: 13, color: '#888', marginTop: 4 }}>{ts.subtitle}</p>
      </div>
      {loadError && <div className="card" style={{ ...card, color: '#991B1B', fontSize: 13 }}>{ts.loadFailed} {loadError}</div>}
      <ConnectionsCard settings={settings} />
      {settings && <GraphTokenCard settings={settings} onSave={save} disabled={!!loadError} />}
      {settings && <SharePointCard settings={settings} onSave={save} disabled={!!loadError} />}
      {settings && <PeopleOsCard settings={settings} onSave={save} disabled={!!loadError} />}
    </div>
  )
}

// ── Connections ───────────────────────────────────────────────────────────────
// Runs every check when the page opens (once the settings are loaded, so the Graph/SharePoint
// rows see them); the Graph + SharePoint rows re-run when the token or target changes.
function ConnectionsCard({ settings }) {
  const { t } = useT()
  const ts = t.settings
  const [results, setResults] = useState({})
  const [running, setRunning] = useState(0)

  const runOne = useCallback(async conn => {
    setResults(r => ({ ...r, [conn.id]: { ...r[conn.id], status: 'checking' } }))
    setRunning(n => n + 1)
    const res = await runConnectionCheck(conn, ts.checks)
    setResults(r => ({ ...r, [conn.id]: res }))
    setRunning(n => n - 1)
  }, [ts])

  const runAll = useCallback(() => CONNECTIONS.forEach(runOne), [runOne])
  const ready = !!settings
  useEffect(() => { if (ready) runAll() }, [ready, runAll])

  const graphKey = `${settings?.msGraphToken || ''}|${JSON.stringify(settings?.sharepoint || {})}|${JSON.stringify(settings?.peopleOs || {})}`
  const firstKey = useRef(null)
  useEffect(() => {
    if (!ready) return
    if (firstKey.current === null) { firstKey.current = graphKey; return }
    CONNECTIONS.filter(c => c.id === 'graph' || c.id === 'sharepoint' || c.id === 'peopleos').forEach(runOne)
  }, [graphKey, ready, runOne])

  const done   = CONNECTIONS.map(c => results[c.id]).filter(r => r && r.status !== 'checking')
  const errors = done.filter(r => r.status === 'error').length
  const warns  = done.filter(r => r.status === 'warn').length
  const status = running > 0 || !ready ? 'checking' : errors ? 'error' : warns ? 'warn' : 'ok'
  const summary = status === 'checking' ? ts.summaryChecking : status === 'ok' ? ts.summaryOk : ts.summary(errors, warns)
  const last = Math.max(0, ...done.map(r => r.checkedAt || 0))

  return (
    <div className="card" style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
        <h3 style={{ margin: 0, flex: 1, fontSize: 15 }}>{ts.connTitle}</h3>
        <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, color: '#555' }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: DOT[status] }} />{summary}
        </span>
        <button className="btn btn-sm" onClick={runAll} disabled={running > 0 || !ready}><Icon name="restore" size={13} />{ts.checkAgain}</button>
      </div>
      <p style={dim}>{ts.connIntro}{last ? ` ${ts.lastChecked(new Date(last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}` : ''}</p>
      <div>
        {CONNECTIONS.map(c => {
          const r = results[c.id] || { status: 'checking' }
          return (
            <div key={c.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '10px 0', borderTop: '1px solid #F3F3F1' }}>
              <span title={ts.statusLabel[r.status]} style={{ width: 10, height: 10, borderRadius: '50%', marginTop: 4, flexShrink: 0, background: DOT[r.status], boxShadow: r.status === 'checking' ? 'none' : `0 0 0 3px ${DOT[r.status]}33` }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{ts.conn[c.id]}</div>
                <div style={{ fontSize: 12, color: '#777', marginTop: 2, wordBreak: 'break-word' }}>{r.status === 'checking' && !r.detail ? ts.summaryChecking : r.detail}</div>
              </div>
              {r.status !== 'checking' && typeof r.ms === 'number' && <span style={{ fontSize: 11, color: '#bbb', whiteSpace: 'nowrap' }}>{r.ms} ms</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Microsoft Graph token ─────────────────────────────────────────────────────
function GraphTokenCard({ settings, onSave, disabled }) {
  const { t } = useT()
  const ts = t.settings
  const stored = normalizeToken(settings.msGraphToken)
  const [token, setToken] = useState(stored)
  const [show,  setShow]  = useState(false)
  const [busy,  setBusy]  = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => { setToken(stored) }, [stored])

  async function persist(value) {
    setBusy(true); setError(null)
    try {
      await onSave({ msGraphToken: value, msGraphTokenSavedAt: value ? new Date().toISOString() : null })
      setSaved(!!value); if (value) setTimeout(() => setSaved(false), 2000)
    } catch (e) { console.error('[settings] save token', e); setError(e?.message || String(e)) }
    finally { setBusy(false) }
  }

  function handleSubmit(e) {
    e.preventDefault()
    const v = normalizeToken(token)
    setToken(v)
    persist(v)
  }

  return (
    <div className="card" style={card}>
      <h3 style={{ margin: '0 0 6px', fontSize: 15 }}>{ts.graphTitle}</h3>
      <p style={dim}>{ts.graphIntro}</p>
      <ol style={{ ...dim, paddingLeft: 20 }}>
        {ts.graphSteps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      <a href={GRAPH_EXPLORER} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ textDecoration: 'none', marginBottom: 14 }}>
        <Icon name="externalLink" size={13} />{ts.graphExplorer}
      </a>
      <form onSubmit={handleSubmit}>
        <div className="field">
          <label>{ts.token}</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input type={show ? 'text' : 'password'} value={token} onChange={e => setToken(e.target.value)}
              placeholder={ts.tokenPh} autoComplete="off" spellCheck={false} style={{ flex: 1 }} />
            <button type="button" className="btn btn-sm" onClick={() => setShow(s => !s)}>{show ? ts.hide : ts.show}</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => { setToken(''); persist('') }} disabled={busy || disabled || !stored}>{ts.clear}</button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || disabled || !token || normalizeToken(token) === stored}>
            {busy ? t.common.saving : saved ? ts.saved : t.common.save}
          </button>
        </div>
      </form>
      {error && <div style={{ marginTop: 8, fontSize: 12, color: '#991B1B' }}>{ts.saveFailed} {error}</div>}
      <TokenStatus token={stored} scopes={scopesFor(exportTarget(settings))} />
    </div>
  )
}

// What the saved token can do, read from the token itself (display-only).
function TokenStatus({ token, scopes }) {
  const { t } = useT()
  const ts = t.settings
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id) }, [])
  const box = { marginTop: 14, fontSize: 12.5, color: '#666', lineHeight: 1.7, borderTop: '1px solid #F3F3F1', paddingTop: 12 }
  if (!token) return <div style={box}>{ts.noToken}</div>
  const info = getTokenInfo(token)
  if (!info) return <div style={box}>{ts.unreadable} (…{token.slice(-6)})</div>

  const mins = tokenMinutesLeft(info, now)
  const expired = mins !== null && mins <= 0
  const canWrite = tokenHasAnyScope(info, scopes)
  const problem = ts.tokenProblem[info.kind]
  return (
    <div style={box}>
      <div>
        {info.account ? ts.tokenFor(info.account) : ts.tokenAnon}:{' '}
        {mins === null ? ts.noExpiry
          : expired ? <span style={{ color: '#B91C1C', fontWeight: 600 }}>{ts.expired}</span>
          : <span style={{ color: mins < 10 ? '#B45309' : '#047857', fontWeight: 600 }}>{ts.validFor(mins)} · {ts.expiresAt(info.expiresAt)}</span>}
      </div>
      <div>
        <span style={{ color: canWrite && !expired ? '#047857' : '#B91C1C', fontWeight: 700 }}>{canWrite && !expired ? '✓' : '✗'}</span> {ts.canExport}
        {!canWrite && <span style={{ color: '#aaa' }}> — {ts.needsScope(scopes[0])}</span>}
      </div>
      {problem && <div style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#7F1D1D' }}>{problem}</div>}
      <details style={{ marginTop: 4 }}>
        <summary style={{ cursor: 'pointer', color: '#aaa' }}>{ts.scopes(info.scopes.length)}</summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
          {info.scopes.map(s => <span key={s} className="badge" style={{ background: '#F3F3F1', color: '#555', fontSize: 10.5 }}>{s}</span>)}
        </div>
      </details>
    </div>
  )
}

// ── SharePoint target ─────────────────────────────────────────────────────────
function SharePointCard({ settings, onSave, disabled }) {
  const { t } = useT()
  const ts = t.settings
  const sp = exportTarget(settings)
  const [form,  setForm]  = useState({ kind: sp.kind, siteUrl: sp.siteUrl || '', library: sp.library || '', folder: sp.folder || '' })
  const [busy,  setBusy]  = useState(false)
  const [note,  setNote]  = useState(null)     // { ok: bool, text }

  const sharepoint = form.kind === 'sharepoint'
  // Accept a pasted Windows path ("Documents\Recruitment") as well as "Documents/Recruitment".
  const clean = { kind: form.kind, siteUrl: sharepoint ? form.siteUrl.trim() : '', library: sharepoint ? form.library.trim() : '', folder: form.folder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') }
  const dirty = !settings.sharepoint || ['kind', 'siteUrl', 'library', 'folder'].some(k => clean[k] !== (sp[k] || ''))
  const F = (k, v) => { setForm(f => ({ ...f, [k]: v })); setNote(null) }

  async function handleSave(e) {
    e.preventDefault()
    setBusy(true); setNote(null)
    try { await onSave({ sharepoint: clean }); setNote({ ok: true, text: ts.saved }) }
    catch (err) { setNote({ ok: false, text: `${ts.saveFailed} ${err?.message || err}` }) }
    finally { setBusy(false) }
  }

  async function handleTest() {
    setBusy(true); setNote(null)
    try {
      const r = await resolveTarget(clean)
      setNote({ ok: true, text: ts.spOk(`${r.siteName}${r.siteName === r.driveName ? '' : ` → ${r.driveName}`}${clean.folder ? ` / ${clean.folder}` : ''}`) })
    } catch (err) { setNote({ ok: false, text: err?.message || String(err) }) }
    finally { setBusy(false) }
  }

  return (
    <div className="card" style={card}>
      <h3 style={{ margin: '0 0 6px', fontSize: 15 }}>{ts.spTitle}</h3>
      <p style={dim}>{ts.spIntro}</p>
      <form onSubmit={handleSave}>
        <div className="field">
          <label>{ts.kind}</label>
          <div style={{ display: 'flex', gap: 16, fontSize: 13 }}>
            {[['onedrive', ts.kindOneDrive], ['sharepoint', ts.kindSharePoint]].map(([k, l]) => (
              <label key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', textTransform: 'none', letterSpacing: 0, fontSize: 13, fontWeight: 500, color: '#1A1A1A', margin: 0 }}>
                <input type="radio" name="sp-kind" checked={form.kind === k} onChange={() => F('kind', k)} style={{ width: 'auto' }} />{l}
              </label>
            ))}
          </div>
        </div>
        {sharepoint && (
          <div className="field">
            <label>{ts.siteUrl}</label>
            <input value={form.siteUrl} onChange={e => F('siteUrl', e.target.value)} placeholder={ts.siteUrlPh} spellCheck={false} />
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: sharepoint ? '1fr 1fr' : '1fr', gap: 12 }}>
          {sharepoint && (
            <div className="field">
              <label>{ts.library}</label>
              <input value={form.library} onChange={e => F('library', e.target.value)} placeholder={ts.libraryPh} />
            </div>
          )}
          <div className="field">
            <label>{ts.folder}</label>
            <input value={form.folder} onChange={e => F('folder', e.target.value)} placeholder={sharepoint ? ts.folderPh : 'Documents/Recruitment'} />
            {!sharepoint && <div style={{ fontSize: 11.5, color: '#999', marginTop: 5 }}>{ts.oneDriveHint}</div>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
          {note && <span style={{ flex: 1, fontSize: 12, color: note.ok ? '#047857' : '#991B1B' }}>{note.text}</span>}
          <button type="button" className="btn btn-sm" onClick={handleTest} disabled={busy || (sharepoint && !clean.siteUrl) || !settings.msGraphToken}>{ts.spTest}</button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || disabled || !dirty}>{busy ? t.common.saving : t.common.save}</button>
        </div>
      </form>
    </div>
  )
}

// ── PeopleOS hand-over ────────────────────────────────────────────────────────
// Key + optional token are secrets: never shown again once saved, only replaced.
function PeopleOsCard({ settings, onSave, disabled }) {
  const { t } = useT()
  const ts = t.settings
  const cfg = peopleOsConfig(settings)
  const [form, setForm] = useState({ owner: cfg.owner, repo: cfg.repo, branch: cfg.branch, secret: '', token: '' })
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)     // { ok: bool, text }
  const F = (k, v) => { setForm(f => ({ ...f, [k]: v })); setNote(null) }

  const next = {
    owner:  form.owner.trim()  || PEOPLE_OS_DEFAULTS.owner,
    repo:   form.repo.trim()   || PEOPLE_OS_DEFAULTS.repo,
    branch: form.branch.trim() || PEOPLE_OS_DEFAULTS.branch,
    secret: form.secret || cfg.secret,
    token:  form.token.trim() || cfg.token,
  }
  const dirty = !!form.secret || !!form.token.trim() || ['owner', 'repo', 'branch'].some(k => next[k] !== cfg[k])

  async function handleSave(e) {
    e.preventDefault()
    setBusy(true); setNote(null)
    try {
      await onSave({ peopleOs: next })
      setForm(f => ({ ...f, secret: '', token: '' }))
      setNote({ ok: true, text: ts.saved })
    } catch (err) { setNote({ ok: false, text: `${ts.saveFailed} ${err?.message || err}` }) }
    finally { setBusy(false) }
  }

  async function handleTest() {
    if (!next.secret) { setNote({ ok: false, text: ts.poNoSecret }); return }
    setBusy(true); setNote(null)
    try {
      const r = await testPeopleOs(next)
      setNote({ ok: true, text: ts.poOk(r.repoName, r.count) })
    } catch (err) { setNote({ ok: false, text: err?.message === 'WRONG_SECRET' ? ts.poWrongSecret : (err?.message || String(err)) }) }
    finally { setBusy(false) }
  }

  async function handleClearToken() {
    setBusy(true); setNote(null)
    try { await onSave({ peopleOs: { ...cfg, token: '' } }); setNote({ ok: true, text: ts.saved }) }
    catch (err) { setNote({ ok: false, text: `${ts.saveFailed} ${err?.message || err}` }) }
    finally { setBusy(false) }
  }

  return (
    <div className="card" style={card}>
      <h3 style={{ margin: '0 0 6px', fontSize: 15 }}>{ts.poTitle}</h3>
      <p style={dim}>{ts.poIntro}</p>
      <form onSubmit={handleSave}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 110px', gap: 12 }}>
          <div className="field"><label>{ts.poOwner}</label><input value={form.owner} onChange={e => F('owner', e.target.value)} placeholder={PEOPLE_OS_DEFAULTS.owner} spellCheck={false} /></div>
          <div className="field"><label>{ts.poRepo}</label><input value={form.repo} onChange={e => F('repo', e.target.value)} placeholder={PEOPLE_OS_DEFAULTS.repo} spellCheck={false} /></div>
          <div className="field"><label>{ts.poBranch}</label><input value={form.branch} onChange={e => F('branch', e.target.value)} placeholder={PEOPLE_OS_DEFAULTS.branch} spellCheck={false} /></div>
        </div>
        <div className="field">
          <label>{ts.poSecret}</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input type={show ? 'text' : 'password'} value={form.secret} onChange={e => F('secret', e.target.value)}
              placeholder={cfg.secret ? ts.poSecretSet : ts.poSecretPh} autoComplete="off" spellCheck={false} style={{ flex: 1 }} />
            <button type="button" className="btn btn-sm" onClick={() => setShow(s => !s)}>{show ? ts.hide : ts.show}</button>
          </div>
        </div>
        <div className="field">
          <label>{ts.poToken}</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input type="password" value={form.token} onChange={e => F('token', e.target.value)}
              placeholder={cfg.token ? ts.poSecretSet : ts.poTokenPh} autoComplete="off" spellCheck={false} style={{ flex: 1 }} />
            {cfg.token && <button type="button" className="btn btn-sm btn-danger" onClick={handleClearToken} disabled={busy || disabled}>{ts.clear}</button>}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center' }}>
          {note && <span style={{ flex: 1, fontSize: 12, color: note.ok ? '#047857' : '#991B1B' }}>{note.text}</span>}
          <button type="button" className="btn btn-sm" onClick={handleTest} disabled={busy}>{ts.poTest}</button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || disabled || !dirty}>{busy ? t.common.saving : t.common.save}</button>
        </div>
      </form>
    </div>
  )
}
