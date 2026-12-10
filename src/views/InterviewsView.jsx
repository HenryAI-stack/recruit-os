// src/views/InterviewsView.jsx
import { useState, useMemo, useRef } from 'react'
import Badge    from '../components/Badge.jsx'
import Icon     from '../components/Icon.jsx'
import { useT } from '../lib/i18n.jsx'
import { improveText, suggestInterviewRating } from '../lib/ai.js'

const AV_COLORS = [['#EBF4FF','#1A56DB'],['#ECFDF5','#065F46'],['#FEF3C7','#92400E'],['#F0EEFF','#4C1D95'],['#FEF2F2','#991B1B']]

function Avatar({ name, photo, size=36 }) {
  if (photo) return <img src={photo} alt="" style={{ width:size,height:size,borderRadius:'50%',objectFit:'cover',flexShrink:0 }} />
  const ini = name.split(' ').filter(Boolean).map(w=>w[0]).join('').toUpperCase().slice(0,2)
  const [bg,color] = AV_COLORS[name.charCodeAt(0)%AV_COLORS.length]
  return <div style={{ width:size,height:size,borderRadius:'50%',background:bg,color,display:'flex',alignItems:'center',justifyContent:'center',fontSize:size*.34,fontWeight:700,flexShrink:0 }}>{ini}</div>
}

function Field({ label,value,onChange,placeholder,multiline,select,type }) {
  return (
    <div className="field">
      <label>{label}</label>
      {select
        ? <select value={value} onChange={e=>onChange(e.target.value)}>
            {select.map(o=>typeof o==='string'?<option key={o} value={o}>{o}</option>:<option key={o.v} value={o.v}>{o.l}</option>)}
          </select>
        : multiline
          ? <textarea value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} />
          : <input type={type||'text'} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} />
      }
    </div>
  )
}

// Backward-compatible: new records use ivStatus string, old ones use done:boolean
// Must check for non-empty string — empty string is falsy and would fall through incorrectly
function getIvStatus(iv) {
  if (iv.ivStatus === 'noshow') return 'noshow'
  if (iv.ivStatus === 'done')   return 'done'
  if (iv.ivStatus === 'planned') return 'planned'
  return iv.done ? 'done' : 'planned'
}

function Chip({ label, active, onClick }) {
  return (
    <button onClick={onClick} style={{
      padding:'5px 12px', borderRadius:100, fontSize:12,
      fontWeight: active ? 600 : 400, cursor:'pointer',
      fontFamily:'inherit', transition:'all .15s',
      border:     active ? '1px solid #1A1A1A' : '1px solid #EBEBEA',
      background: active ? '#1A1A1A' : '#fff',
      color:      active ? '#fff'    : '#888',
    }}>{label}</button>
  )
}

export default function InterviewsView({ jobs, candidates, interviews, persistInterviews, onSelectCandidate }) {
  const { t, lang, TYPE_DISPLAY } = useT()
  const ti = t.interviews; const tc = t.common

  // ── Filter / search state ────────────────────────────────────────────────
  const [search,       setSearch]       = useState('')
  const [filterStatus, setFilterStatus] = useState('all')   // all | planned | done
  const [filterType,   setFilterType]   = useState('all')
  const [filterJob,    setFilterJob]    = useState('all')
  const [filterRating, setFilterRating] = useState(0)       // 0 = all, 1–5 = minimum stars

  // ── Edit state ───────────────────────────────────────────────────────────
  const [editingId,          setEditingId]          = useState(null)
  const [editForm,           setEditForm]           = useState({})
  const [saving,             setSaving]             = useState(false)
  const [feedbackImproving,  setFeedbackImproving]  = useState(false)
  const [feedbackAiApplied,  setFeedbackAiApplied]  = useState(false)
  const [feedbackError,      setFeedbackError]      = useState(null)
  const feedbackRef = useRef('')   // always holds latest feedback value — avoids stale closure
  const [ratingSuggesting,   setRatingSuggesting]   = useState(false)
  const [ratingSuggestion,   setRatingSuggestion]   = useState(null)   // { rating, reason } — shown, never applied silently
  const [ratingAiApplied,    setRatingAiApplied]    = useState(false)
  const [ratingError,        setRatingError]        = useState(null)

  const F = (k,v) => {
    setEditForm(f=>({...f,[k]:v}))
    if (k==='feedback') { feedbackRef.current = v; setFeedbackAiApplied(false); setFeedbackError(null); setRatingError(null) }
    if (k==='rating')   setRatingAiApplied(false)
  }

  async function triggerFeedbackImprove() {
    const text = feedbackRef.current
    if (!text || text.trim().length < 15 || feedbackImproving) return
    setFeedbackImproving(true); setFeedbackError(null)
    try {
      const improved = await improveText(text, lang)
      if (improved) {
        setEditForm(f=>({...f, feedback: improved}))
        feedbackRef.current = improved
        setFeedbackAiApplied(true)
      }
    } catch(e) {
      console.error('OpenRouter error:', e)
      setFeedbackError(lang==='de' ? `KI-Fehler: ${e.message}` : `AI error: ${e.message}`)
    } finally { setFeedbackImproving(false) }
  }

  async function triggerRatingSuggest(iv) {
    const text = feedbackRef.current
    if (!text || text.trim().length < 15 || ratingSuggesting) return
    const job = jobs.find(x=>x.id===iv.jobId)
    setRatingSuggesting(true); setRatingError(null); setRatingSuggestion(null)
    try {
      const s = await suggestInterviewRating({ feedback: text, interviewType: TYPE_DISPLAY[editForm.type]||editForm.type, jobTitle: job?.title }, lang)
      if (s) setRatingSuggestion(s)
    } catch(e) {
      console.error('AI rating error:', e)
      setRatingError(`${ti.aiError}: ${e.message}`)
    } finally { setRatingSuggesting(false) }
  }
  function acceptRatingSuggestion() {
    if (!ratingSuggestion) return
    setEditForm(f=>({...f, rating: ratingSuggestion.rating}))
    setRatingSuggestion(null); setRatingAiApplied(true)
  }

  // ── Derived filter options ───────────────────────────────────────────────
  const allTypes = useMemo(() => [...new Set(interviews.map(i=>i.type).filter(Boolean))], [interviews])
  const allJobs  = useMemo(() => jobs.filter(j => interviews.some(i=>i.jobId===j.id)), [interviews,jobs])

  // ── Filtered interviews ──────────────────────────────────────────────────
  const filtered = useMemo(() => {
    const q = search.toLowerCase()
    return interviews.filter(iv => {
      const c = candidates.find(x=>x.id===iv.candidateId)
      const j = jobs.find(x=>x.id===iv.jobId)
      const name = c ? `${c.firstName} ${c.lastName}`.toLowerCase() : ''
      const matchSearch = !q ||
        name.includes(q) ||
        (iv.type||'').toLowerCase().includes(q) ||
        (iv.interviewer||'').toLowerCase().includes(q) ||
        (j?.title||'').toLowerCase().includes(q) ||
        (iv.feedback||'').toLowerCase().includes(q)
      const matchStatus = filterStatus==='all' || getIvStatus(iv)===filterStatus
      const matchType   = filterType==='all'   || iv.type===filterType
      const matchJob    = filterJob==='all'    || iv.jobId===filterJob
      const matchRating = filterRating === 0 || iv.rating >= filterRating
      return matchSearch && matchStatus && matchType && matchJob && matchRating
    }).sort((a,b) => new Date(b.createdAt||0) - new Date(a.createdAt||0))
  }, [interviews, candidates, jobs, search, filterStatus, filterType, filterJob])

  const planned   = filtered.filter(i=>getIvStatus(i)==='planned')
  const completed = filtered.filter(i=>getIvStatus(i)==='done')
  const noshow    = filtered.filter(i=>getIvStatus(i)==='noshow')

  // Interviews whose candidateId no longer matches any existing candidate
  // (e.g. candidate was deleted). These render as nothing in the normal
  // sections, so surface them separately with a delete option.
  const orphaned = interviews.filter(iv => !candidates.find(c => c.id === iv.candidateId))

  // ── Edit handlers ────────────────────────────────────────────────────────
  function startEdit(iv) {
    setEditForm({ type:iv.type, scheduledAt:iv.scheduledAt||'', interviewer:iv.interviewer||'', ivStatus:getIvStatus(iv), done:iv.done, feedback:iv.feedback||'', rating:iv.rating||0 })
    feedbackRef.current = iv.feedback || ''
    setFeedbackAiApplied(false); setFeedbackError(null)
    setRatingSuggestion(null); setRatingAiApplied(false); setRatingError(null); setRatingSuggesting(false)
    setEditingId(iv.id)
  }
  async function handleSave() {
    setSaving(true)
    const normalised = { ...editForm, ivStatus: editForm.ivStatus||'planned', done: (editForm.ivStatus||'planned')==='done' }
    await persistInterviews(interviews.map(i=>i.id===editingId?{...i,...normalised}:i))
    setEditingId(null); setSaving(false)
  }
  async function handleDelete(id) {
    if (!window.confirm(ti.confirmDelete)) return
    await persistInterviews(interviews.filter(i=>i.id!==id))
  }

  const ratingOpts = [
    {v:'0',l:ti.noRating},{v:'1',l:'★ 1/5'},{v:'2',l:'★★ 2/5'},
    {v:'3',l:'★★★ 3/5'}, {v:'4',l:'★★★★ 4/5'},{v:'5',l:'★★★★★ 5/5'},
  ]

  function renderIvCard(iv) {
    const c = candidates.find(x=>x.id===iv.candidateId)
    const j = jobs.find(x=>x.id===iv.jobId)
    if (!c) return null
    const name      = `${c.firstName} ${c.lastName}`
    const isEditing = editingId===iv.id

    return (
      <div style={{ background:'#fff', border:'1px solid #EBEBEA', borderRadius:12, marginBottom:10, overflow:'hidden', boxShadow:'0 1px 3px rgba(0,0,0,.04)' }}>
        {/* Header row */}
        <div style={{ display:'flex', alignItems:'center', gap:12, padding:'13px 16px' }}>
          <Avatar name={name} photo={c.photo} size={36} />
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
              <span
                onClick={() => onSelectCandidate?.(c.id)}
                style={{ fontSize:13, fontWeight:700, color: onSelectCandidate ? '#1A56DB' : undefined, cursor: onSelectCandidate ? 'pointer' : 'default' }}
              >{name}</span>
              <span style={{ fontSize:12, color:'#888' }}>— {TYPE_DISPLAY[iv.type]||iv.type}</span>
            </div>
            <div style={{ display:'flex', gap:12, fontSize:11, color:'#aaa', marginTop:3, flexWrap:'wrap' }}>
              {j && <span style={{ display:'flex',alignItems:'center',gap:3 }}><Icon name="briefcase" size={11} color="#ccc" />{j.title}</span>}
              <span   style={{ display:'flex',alignItems:'center',gap:3 }}><Icon name="calendar"  size={11} color="#ccc" />{iv.scheduledAt?.replace('T',' ').slice(0,16)||tc.noData}</span>
              <span   style={{ display:'flex',alignItems:'center',gap:3 }}><Icon name="users"     size={11} color="#ccc" />{iv.interviewer||tc.noData}</span>
            </div>
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
            <Badge status={c.status} />
            {(() => {
                const s = getIvStatus(iv)
                const bg  = s==='done'?'#ECFDF5':s==='noshow'?'#FEF2F2':'#EBF4FF'
                const col = s==='done'?'#065F46':s==='noshow'?'#991B1B':'#1A56DB'
                const lbl = s==='done'?ti.statusDone:s==='noshow'?ti.statusNoShow:ti.statusPlanned
                return <span style={{ fontSize:11, padding:'2px 8px', borderRadius:100, fontWeight:600, background:bg, color:col, whiteSpace:'nowrap' }}>{lbl}</span>
              })()}
            <button className="btn btn-ghost btn-icon" title={tc.edit} onClick={() => isEditing ? setEditingId(null) : startEdit(iv)}>
              <Icon name={isEditing?'x':'edit'} size={14} color="#aaa" />
            </button>
            <button className="btn btn-ghost btn-icon" title={tc.delete} onClick={() => handleDelete(iv.id)}>
              <Icon name="trash" size={14} color="#f87171" />
            </button>
          </div>
        </div>

        {/* Feedback (collapsed view) */}
        {!isEditing && iv.feedback && (
          <div style={{ padding:'0 16px 12px', borderTop:'1px solid #F3F3F1' }}>
            <p style={{ fontSize:12,color:'#555',padding:'8px 10px',background:'#F7F7F5',borderRadius:8,lineHeight:1.65,marginTop:10 }}>{iv.feedback}</p>
            {iv.rating>0 && <p style={{ color:'#F59E0B',fontSize:12,marginTop:5 }}>{'★'.repeat(iv.rating)}{'☆'.repeat(5-iv.rating)}</p>}
          </div>
        )}

        {/* Inline edit form */}
        {isEditing && (
          <div style={{ padding:'14px 16px', borderTop:'1px solid #EBEBEA', background:'#FAFAF9' }}>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
              <Field label={ti.type}        value={editForm.type}         onChange={v=>F('type',v)}         select={ti.types} />
              <Field label={ti.dateTime}    value={editForm.scheduledAt}  onChange={v=>F('scheduledAt',v)}  type="datetime-local" />
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12 }}>
              <Field label={ti.interviewer} value={editForm.interviewer}  onChange={v=>F('interviewer',v)}  placeholder="Name" />
              <Field label={ti.statusLabel} value={editForm.ivStatus||'planned'} onChange={v=>F('ivStatus',v)} select={[{v:'planned',l:ti.statusPlanned},{v:'done',l:ti.statusDone},{v:'noshow',l:ti.statusNoShow}]} />
            </div>
            {/* Feedback with AI improvement */}
            <div className="field">
              <label style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:6 }}>
                <span>{ti.feedback}</span>
                <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                  {feedbackImproving && (
                    <span style={{ display:'flex', alignItems:'center', gap:4, fontSize:10, color:'#7C3AED', fontWeight:600, textTransform:'uppercase', letterSpacing:'.05em' }}>
                      <span style={{ width:7, height:7, borderRadius:'50%', background:'#7C3AED', display:'inline-block', animation:'pulse 1s ease-in-out infinite' }} />
                      {lang==='de' ? 'KI verbessert…' : 'AI improving…'}
                    </span>
                  )}
                  {feedbackAiApplied && !feedbackImproving && (
                    <span style={{ fontSize:10, color:'#10B981', fontWeight:600 }}>✦ {lang==='de' ? 'KI verbessert' : 'AI improved'}</span>
                  )}
                  <button
                    type="button"
                    onClick={triggerFeedbackImprove}
                    disabled={feedbackImproving || !editForm.feedback || editForm.feedback.trim().length < 15}
                    style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'2px 8px', borderRadius:6, fontSize:10, fontWeight:600, cursor:'pointer', border:'1px solid #C4B5FD', background:'#F0EEFF', color:'#5B21B6', fontFamily:'inherit', opacity:(!editForm.feedback || editForm.feedback.trim().length < 15) ? 0.4 : 1 }}>
                    ✦ {lang==='de' ? 'Verbessern' : 'Improve'}
                  </button>
                </div>
              </label>
              <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}`}</style>
              <textarea
                value={editForm.feedback}
                onChange={e => F('feedback', e.target.value)}
                placeholder={lang==='de' ? 'Gesprächsnotizen… (per Klick auf ✦ Verbessern)' : 'Interview notes… (click ✦ Improve to enhance)'}
                disabled={feedbackImproving}
                style={{ opacity: feedbackImproving ? 0.6 : 1, transition:'opacity .2s' }}
              />
              {feedbackError && <p style={{ fontSize:11, color:'#EF4444', marginTop:4 }}>{feedbackError}</p>}
            </div>
            {/* Rating with AI suggestion (from Feedback & Notes) */}
            <div className="field">
              <label style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:6 }}>
                <span>{ti.rating}</span>
                <div style={{ display:'flex', alignItems:'center', gap:6 }}>
                  {ratingSuggesting && (
                    <span style={{ display:'flex', alignItems:'center', gap:4, fontSize:10, color:'#7C3AED', fontWeight:600, textTransform:'uppercase', letterSpacing:'.05em' }}>
                      <span style={{ width:7, height:7, borderRadius:'50%', background:'#7C3AED', display:'inline-block', animation:'pulse 1s ease-in-out infinite' }} />
                      {ti.aiRating}
                    </span>
                  )}
                  {ratingAiApplied && !ratingSuggesting && (
                    <span style={{ fontSize:10, color:'#10B981', fontWeight:600 }}>{ti.aiAccepted}</span>
                  )}
                  {(() => {
                    const tooShort = !editForm.feedback || editForm.feedback.trim().length < 15
                    return (
                      <button
                        type="button"
                        onClick={() => triggerRatingSuggest(iv)}
                        disabled={ratingSuggesting || feedbackImproving || tooShort}
                        title={tooShort ? ti.aiRateHint : undefined}
                        style={{ display:'inline-flex', alignItems:'center', gap:4, padding:'2px 8px', borderRadius:6, fontSize:10, fontWeight:600, cursor: tooShort ? 'not-allowed' : 'pointer', border:'1px solid #C4B5FD', background:'#F0EEFF', color:'#5B21B6', fontFamily:'inherit', opacity: tooShort ? 0.4 : 1 }}>
                        ✦ {ti.aiRate}
                      </button>
                    )
                  })()}
                </div>
              </label>
              <select value={String(editForm.rating)} onChange={e=>F('rating',Number(e.target.value))}>
                {ratingOpts.map(o=><option key={o.v} value={o.v}>{o.l}</option>)}
              </select>
              {ratingSuggestion && (
                <div style={{ marginTop:8, padding:'10px 12px', border:'1px solid #C4B5FD', background:'#F7F5FF', borderRadius:8 }}>
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, flexWrap:'wrap' }}>
                    <span style={{ fontSize:12, fontWeight:600, color:'#5B21B6' }}>
                      ✦ {ti.aiSuggestion}:{' '}
                      <span style={{ color:'#F59E0B' }}>{'★'.repeat(ratingSuggestion.rating)}{'☆'.repeat(5-ratingSuggestion.rating)}</span>
                      <span style={{ color:'#888', fontWeight:400 }}> {ratingSuggestion.rating}/5</span>
                    </span>
                    <div style={{ display:'flex', gap:6 }}>
                      <button type="button" className="btn btn-sm" onClick={()=>setRatingSuggestion(null)}>{ti.aiDismiss}</button>
                      <button type="button" className="btn btn-primary btn-sm" onClick={acceptRatingSuggestion}>{ti.aiAccept}</button>
                    </div>
                  </div>
                  {ratingSuggestion.reason && <p style={{ fontSize:12, color:'#555', lineHeight:1.55, marginTop:6 }}>{ratingSuggestion.reason}</p>}
                </div>
              )}
              {ratingError && <p style={{ fontSize:11, color:'#EF4444', marginTop:4 }}>{ratingError}</p>}
            </div>

            {/* Mandatory rating warning */}
            {(editForm.ivStatus||'planned') === 'done' && (editForm.rating||0) === 0 && (
              <p style={{ fontSize:11, color:'#E24B4A', marginBottom:4, display:'flex', alignItems:'center', gap:4 }}>
                ⚠ {lang==='de' ? 'Bewertung ist bei abgeschlossenen Gesprächen erforderlich.' : 'Rating is required for completed interviews.'}
              </p>
            )}

            <div style={{ display:'flex', gap:8, justifyContent:'flex-end', marginTop:4 }}>
              <button className="btn btn-sm" onClick={()=>setEditingId(null)}>{tc.cancel}</button>
              <button className="btn btn-primary btn-sm" onClick={handleSave}
                disabled={saving || ((editForm.ivStatus||'planned') === 'done' && (editForm.rating||0) === 0)}>
                <Icon name="save" size={13} color="#fff" />{saving?tc.saving:tc.save}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const hasResults = planned.length > 0 || completed.length > 0 || noshow.length > 0

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{ti.title}</h1>
          <p className="page-sub">
            {interviews.length > 0
              ? ti.subtitle.replace('{planned}',interviews.filter(i=>getIvStatus(i)==='planned').length).replace('{done}',interviews.filter(i=>getIvStatus(i)==='done').length)
              : ti.noInterviewsSub}
          </p>
        </div>
      </div>

      {interviews.length > 0 && (
        <>
          {/* Search bar */}
          <div style={{ position:'relative', marginBottom:14 }}>
            <Icon name="search" size={14} color="#bbb" style={{ position:'absolute', left:12, top:'50%', transform:'translateY(-50%)', pointerEvents:'none' }} />
            <input
              value={search}
              onChange={e=>setSearch(e.target.value)}
              placeholder={t.lang === 'de' ? 'Name, Gesprächsart, Interviewer…' : 'Name, type, interviewer…'}
              style={{ width:'100%', padding:'9px 12px 9px 36px', border:'1px solid #EBEBEA', borderRadius:9, fontSize:13, background:'#fff', fontFamily:'inherit' }}
            />
            {search && (
              <button onClick={()=>setSearch('')} style={{ position:'absolute', right:10, top:'50%', transform:'translateY(-50%)', border:'none', background:'none', cursor:'pointer', color:'#aaa', display:'flex' }}>
                <Icon name="x" size={14} color="#bbb" />
              </button>
            )}
          </div>

          {/* Filter row */}
          <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom:18, alignItems:'center' }}>

            {/* Status filter */}
            <Chip label={tc.all}           active={filterStatus==='all'}     onClick={()=>setFilterStatus('all')} />
            <Chip label={ti.statusPlanned} active={filterStatus==='planned'} onClick={()=>setFilterStatus('planned')} />
            <Chip label={ti.statusDone}    active={filterStatus==='done'}    onClick={()=>setFilterStatus('done')} />
            <Chip label={ti.statusNoShow}  active={filterStatus==='noshow'}  onClick={()=>setFilterStatus('noshow')} />

            {/* Separator */}
            {(allTypes.length > 0 || allJobs.length > 0) && (
              <span style={{ width:1, height:20, background:'#EBEBEA', margin:'0 4px' }} />
            )}

            {/* Type dropdown */}
            {allTypes.length > 0 && (
              <select value={filterType} onChange={e=>setFilterType(e.target.value)} style={{
                padding:'5px 28px 5px 10px', borderRadius:8, fontSize:12, border:'1px solid #EBEBEA',
                background:'#fff', cursor:'pointer', color: filterType==='all'?'#888':'#1A1A1A',
                fontWeight: filterType==='all'?400:600, fontFamily:'inherit', appearance:'none',
                backgroundImage:`url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23aaa'/%3E%3C/svg%3E")`,
                backgroundRepeat:'no-repeat', backgroundPosition:'right 9px center',
              }}>
                <option value="all">{ti.type}: {tc.all}</option>
                {allTypes.map(tp => <option key={tp} value={tp}>{TYPE_DISPLAY[tp]||tp}</option>)}
              </select>
            )}

            {/* Job dropdown — with location in brackets */}
            {allJobs.length > 0 && (
              <select value={filterJob} onChange={e=>setFilterJob(e.target.value)} style={{
                padding:'5px 28px 5px 10px', borderRadius:8, fontSize:12, border:'1px solid #EBEBEA',
                background:'#fff', cursor:'pointer', color: filterJob==='all'?'#888':'#1A1A1A',
                fontWeight: filterJob==='all'?400:600, fontFamily:'inherit', appearance:'none',
                backgroundImage:`url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23aaa'/%3E%3C/svg%3E")`,
                backgroundRepeat:'no-repeat', backgroundPosition:'right 9px center',
              }}>
                <option value="all">{t.nav.jobs}: {tc.all}</option>
                {allJobs.map(j => (
                  <option key={j.id} value={j.id}>{j.title}{j.location?` (${j.location})`:''}</option>
                ))}
              </select>
            )}

            {/* Star rating filter */}
            <select value={filterRating} onChange={e=>setFilterRating(Number(e.target.value))} style={{
              padding:'5px 28px 5px 10px', borderRadius:8, fontSize:12, border:'1px solid #EBEBEA',
              background:'#fff', cursor:'pointer', color: filterRating===0?'#888':'#1A1A1A',
              fontWeight: filterRating===0?400:600, fontFamily:'inherit', appearance:'none',
              backgroundImage:`url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M0 0l5 6 5-6z' fill='%23aaa'/%3E%3C/svg%3E")`,
              backgroundRepeat:'no-repeat', backgroundPosition:'right 9px center',
            }}>
              <option value={0}>{lang==='de'?'Alle Bewertungen':'All Ratings'}</option>
              <option value={5}>★★★★★ (5)</option>
              <option value={4}>★★★★☆ (4+)</option>
              <option value={3}>★★★☆☆ (3+)</option>
              <option value={2}>★★☆☆☆ (2+)</option>
              <option value={1}>★☆☆☆☆ (1+)</option>
            </select>

            {/* Clear all */}
            {(filterStatus!=='all' || filterType!=='all' || filterJob!=='all' || filterRating!==0 || search) && (
              <button className="btn btn-sm" style={{ marginLeft:'auto', color:'#888' }}
                onClick={()=>{ setSearch(''); setFilterStatus('all'); setFilterType('all'); setFilterJob('all'); setFilterRating(0) }}>
                <Icon name="x" size={12} color="#aaa" />
                {lang==='de' ? 'Filter zurücksetzen' : 'Clear filters'}
              </button>
            )}
          </div>

          {/* No results */}
          {!hasResults && (
            <div style={{ textAlign:'center', padding:'40px 0', color:'#ccc' }}>
              <Icon name="search" size={32} color="#ddd" style={{ margin:'0 auto 12px', display:'block' }} />
              <p style={{ fontSize:14, color:'#bbb' }}>{t.lang === 'de' ? 'Keine Treffer' : 'No results found'}</p>
            </div>
          )}
        </>
      )}

      {/* Empty state (no interviews at all) */}
      {interviews.length===0 && (
        <div style={{ textAlign:'center', padding:'70px 0', color:'#ccc' }}>
          <Icon name="calendar" size={40} color="#ddd" style={{ margin:'0 auto 14px', display:'block' }} />
          <p style={{ fontSize:14, fontWeight:500, color:'#bbb' }}>{ti.noInterviews}</p>
          <p style={{ fontSize:13, marginTop:6 }}>{ti.noInterviewsSub}</p>
        </div>
      )}

      {/* Planned */}
      {planned.length>0 && (
        <div style={{ marginBottom:24 }}>
          <div className="section-header">
            <span className="section-title" style={{ display:'flex', alignItems:'center', gap:6 }}>
              <Icon name="clock" size={14} color="#3B82F6" />{ti.planned}
              <span style={{ fontSize:11, color:'#aaa', fontWeight:400 }}>({planned.length})</span>
            </span>
          </div>
          {planned.map(iv=><div key={iv.id}>{renderIvCard(iv)}</div>)}
        </div>
      )}

      {/* Completed */}
      {completed.length>0 && (
        <div>
          <div className="section-header">
            <span className="section-title" style={{ display:'flex', alignItems:'center', gap:6 }}>
              <Icon name="check" size={14} color="#10B981" />{ti.completed}
              <span style={{ fontSize:11, color:'#aaa', fontWeight:400 }}>({completed.length})</span>
            </span>
          </div>
          {completed.map(iv=><div key={iv.id}>{renderIvCard(iv)}</div>)}
        </div>
      )}

      {noshow.length>0 && (
        <div style={{ marginTop: completed.length>0 ? 24 : 0 }}>
          <div className="section-header">
            <span className="section-title" style={{ display:'flex', alignItems:'center', gap:6 }}>
              <Icon name="x" size={14} color="#EF4444" />{ti.statusNoShow}
              <span style={{ fontSize:11, color:'#aaa', fontWeight:400 }}>({noshow.length})</span>
            </span>
          </div>
          {noshow.map(iv=><div key={iv.id}>{renderIvCard(iv)}</div>)}
        </div>
      )}

      {/* Orphaned interviews — candidate no longer exists */}
      {orphaned.length>0 && (
        <div style={{ marginTop:24, padding:'14px 16px', background:'#FFFBEB', border:'1px solid #FDE68A', borderRadius:10 }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:8, marginBottom:10 }}>
            <span style={{ display:'flex', alignItems:'center', gap:6, fontSize:13, fontWeight:700, color:'#92400E' }}>
              ⚠ {lang==='de' ? 'Fehlerhafte Gespräche' : 'Orphaned interviews'}
              <span style={{ fontSize:11, color:'#B45309', fontWeight:400 }}>({orphaned.length})</span>
            </span>
            <button
              onClick={async () => {
                if (!window.confirm(lang==='de' ? `${orphaned.length} fehlerhafte Gespräche löschen?` : `Delete ${orphaned.length} orphaned interview(s)?`)) return
                const ids = new Set(orphaned.map(o=>o.id))
                await persistInterviews(interviews.filter(i=>!ids.has(i.id)))
              }}
              style={{ display:'inline-flex', alignItems:'center', gap:5, padding:'5px 11px', borderRadius:8, fontSize:12, fontWeight:600, cursor:'pointer', border:'1px solid #FCA5A5', background:'#fff', color:'#991B1B', fontFamily:'inherit' }}>
              <Icon name="trash" size={12} color="#991B1B" />{lang==='de' ? 'Alle löschen' : 'Delete all'}
            </button>
          </div>
          <p style={{ fontSize:11, color:'#92400E', marginBottom:10, lineHeight:1.5 }}>
            {lang==='de'
              ? 'Diese Gespräche verweisen auf einen Bewerber, der nicht mehr existiert (z. B. gelöscht oder archiviert).'
              : 'These interviews reference a candidate that no longer exists (e.g. deleted or archived).'}
          </p>
          {orphaned.map(iv => (
            <div key={iv.id} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:10, padding:'8px 10px', background:'#fff', borderRadius:8, marginBottom:6, fontSize:12 }}>
              <div style={{ color:'#555' }}>
                <strong>{TYPE_DISPLAY[iv.type]||iv.type}</strong>
                {' · '}{iv.interviewer || (lang==='de'?'kein Interviewer':'no interviewer')}
                {' · '}{iv.scheduledAt?.replace('T',' ').slice(0,16) || tc.noData}
                <span style={{ color:'#bbb', marginLeft:6 }}>candidateId: {iv.candidateId || '–'}</span>
              </div>
              <button onClick={async () => { await persistInterviews(interviews.filter(i=>i.id!==iv.id)) }}
                style={{ border:'none', background:'none', cursor:'pointer', color:'#EF4444', display:'flex', flexShrink:0 }}>
                <Icon name="trash" size={14} color="#EF4444" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
