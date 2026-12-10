// src/views/UnlockPage.jsx
// Shown after Google sign-in: the passphrase unlocks the GitHub token, the AI key and the data.
import { useState } from 'react'
import { useT } from '../lib/i18n.jsx'
import Icon     from '../components/Icon.jsx'
import { readVault, getSession, lock } from '../lib/session.js'
import { unlockFromVault, unlockWithCredentials, hasLegacyData, migrateLegacy, completeSetup, MIN_PASSPHRASE } from '../lib/unlock.js'

// Only present until the one-time migration is done (see deploy.yml)
const BUILT_LEGACY = import.meta.env.VITE_LEGACY_ENCRYPTION_SECRET || ''

const input = { width:'100%', padding:'9px 12px', border:'1px solid #EBEBEA', borderRadius:8, fontSize:13, fontFamily:'inherit', boxSizing:'border-box', marginBottom:12 }
const label = { display:'block', fontSize:11, fontWeight:600, color:'#666', marginBottom:5, textAlign:'left' }
const link  = { border:'none', background:'none', color:'#888', fontSize:12, cursor:'pointer', fontFamily:'inherit', textDecoration:'underline', padding:0 }

export default function UnlockPage({ onUnlocked, onLogout }) {
  const { t } = useT()
  const tu = t.unlock
  const [mode,     setMode]     = useState(() => readVault() ? 'vault' : 'creds')   // vault | creds | setup
  const [pass,     setPass]     = useState('')
  const [token,    setToken]    = useState('')
  const [orKey,    setOrKey]    = useState('')
  const [confirm,  setConfirm]  = useState('')
  const [legacy,   setLegacy]   = useState(BUILT_LEGACY)
  const [migrate,  setMigrate]  = useState(false)
  const [busy,     setBusy]     = useState(false)
  const [progress, setProgress] = useState(null)
  const [error,    setError]    = useState(null)

  function showError(e) {
    console.error('[unlock]', e)
    setError(e.code === 'WRONG_PASSPHRASE'    ? tu.wrongPass
           : e.code === 'WRONG_LEGACY_SECRET' ? tu.wrongLegacy
           : e.message)
  }

  async function submitUnlock(e) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const res = mode === 'vault' ? await unlockFromVault(pass) : await unlockWithCredentials(pass, token, orKey)
      if (res === 'ok') return onUnlocked()
      setMigrate(await hasLegacyData())
      setMode('setup')
    } catch (err) { showError(err) }
    finally { setBusy(false) }
  }

  async function submitSetup(e) {
    e.preventDefault()
    setError(null)
    if (pass.length < MIN_PASSPHRASE) return setError(tu.tooShort(MIN_PASSPHRASE))
    if (pass !== confirm)             return setError(tu.mismatch)
    setBusy(true)
    try {
      const s = getSession()
      if (migrate) await migrateLegacy(legacy, s.dataKey, (i, n) => setProgress(tu.progress(i, n)))
      await completeSetup(s)
      onUnlocked()
    } catch (err) { showError(err) }
    finally { setBusy(false); setProgress(null) }
  }

  function backToStart() {
    lock(); setConfirm(''); setError(null)
    setMode(readVault() ? 'vault' : 'creds')
  }

  const setup = mode === 'setup'
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', minHeight:'100vh', background:'#F7F7F5' }}>
      <form onSubmit={setup ? submitSetup : submitUnlock} style={{ background:'#fff', borderRadius:16, padding:'36px 32px', width:400, boxShadow:'0 1px 4px rgba(0,0,0,.08)', border:'1px solid #EBEBEA' }}>
        <div style={{ width:44, height:44, background:'linear-gradient(135deg,#1A1A1A,#444)', borderRadius:12, display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 16px' }}>
          <Icon name="lock" size={20} color="#fff" />
        </div>
        <h1 style={{ fontSize:20, fontWeight:700, marginBottom:8, textAlign:'center' }}>{setup ? tu.setupTitle : tu.title}</h1>
        <p style={{ fontSize:12, color:'#888', lineHeight:1.6, marginBottom:20, textAlign:'center' }}>
          {setup ? (migrate ? tu.setupMigrate : tu.setupFresh) : mode === 'creds' ? tu.introNew : tu.intro}
        </p>

        {!setup && <>
          <label style={label}>{tu.passphrase}</label>
          <input style={input} type="password" autoComplete="current-password" autoFocus value={pass} onChange={e => setPass(e.target.value)} required />
          {mode === 'creds' && <>
            <label style={label}>{tu.token}</label>
            <input style={input} type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} required />
            <label style={label}>{tu.openrouter}</label>
            <input style={input} type="password" autoComplete="off" value={orKey} onChange={e => setOrKey(e.target.value)} />
          </>}
        </>}

        {setup && <>
          <label style={label}>{tu.confirm}</label>
          <input style={input} type="password" autoComplete="new-password" autoFocus value={confirm} onChange={e => setConfirm(e.target.value)} required />
          {migrate && (BUILT_LEGACY
            ? <p style={{ fontSize:11, color:'#888', marginBottom:12 }}>{tu.legacyBuilt}</p>
            : <>
                <label style={label}>{tu.legacy}</label>
                <input style={input} type="password" autoComplete="off" value={legacy} onChange={e => setLegacy(e.target.value)} required />
              </>)}
        </>}

        {error && <div style={{ marginBottom:12, padding:'9px 12px', background:'#FEF2F2', border:'1px solid #FECACA', borderRadius:8, fontSize:12, color:'#991B1B', lineHeight:1.5 }}>{error}</div>}
        {progress && <div style={{ marginBottom:12, fontSize:12, color:'#666' }}>{progress}</div>}

        <button type="submit" disabled={busy} className="btn" style={{ width:'100%', padding:'10px 16px', borderRadius:10, border:'none', background:'#1A1A1A', color:'#fff', fontSize:14, fontFamily:'inherit', cursor: busy ? 'wait' : 'pointer', opacity: busy ? .7 : 1 }}>
          {busy ? (progress || tu.working) : setup ? tu.start : tu.submit}
        </button>

        <div style={{ display:'flex', justifyContent:'space-between', marginTop:16 }}>
          {setup
            ? <button type="button" style={link} onClick={backToStart} disabled={busy}>{tu.back}</button>
            : mode === 'vault'
              ? <button type="button" style={link} onClick={() => { setMode('creds'); setError(null) }}>{tu.changeCreds}</button>
              : readVault()
                ? <button type="button" style={link} onClick={() => { setMode('vault'); setError(null) }}>{tu.useVault}</button>
                : <span />}
          <button type="button" style={link} onClick={onLogout} disabled={busy}>{tu.logout}</button>
        </div>
      </form>
    </div>
  )
}
