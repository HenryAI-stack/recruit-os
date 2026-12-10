// src/lib/ai.js
import { getOpenRouterKey } from './session.js'
import { getIdToken } from './auth.js'

// AI proxy (shared with PeopleOS, a Vercel function holding the OpenRouter key): the browser
// only talks to the proxy, so it works on networks that block openrouter.ai. It checks the
// Firebase sign-in token + allowed email. Without a proxy URL, calls go to OpenRouter directly
// with the key from the vault.
const PROXY_URL      = (import.meta.env.VITE_AI_PROXY_URL || '').trim()
export const AI_PROXY_URL = PROXY_URL
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const ENDPOINT       = PROXY_URL || OPENROUTER_URL
const SERVICE        = PROXY_URL ? `AI-Proxy (${new URL(PROXY_URL).host})` : 'OpenRouter'
// Proxy: same default as PeopleOS (the proxy's OPENROUTER_MODEL env var can override it).
// Direct: the free router, which picks a random free model per request.
const MODEL = import.meta.env.VITE_OPENROUTER_MODEL || (PROXY_URL ? 'google/gemini-3.5-flash-lite' : 'openrouter/free')
// The proxy forwards only model / max_tokens / messages / reasoning. Thinking counts against
// max_tokens, so keep it minimal and leave room for the visible answer (CV JSON + notes).
const PROXY_DEFAULTS = { max_tokens: 1500, reasoning: { effort: 'minimal', exclude: true } }

async function authHeaders() {
  if (PROXY_URL) {
    const idToken = await getIdToken()
    if (!idToken) throw Object.assign(new Error('AI: nicht angemeldet / not signed in – reload'), { status: 401 })
    return { 'Authorization': `Bearer ${idToken}`, 'Content-Type': 'application/json' }
  }
  const KEY = getOpenRouterKey()
  if (!KEY) {
    const err = new Error('OpenRouter: kein API-Schlüssel hinterlegt / no API key set (Zugangsdaten ändern / change access data)')
    err.status = 401
    throw err
  }
  return { 'Authorization': `Bearer ${KEY}`, 'Content-Type': 'application/json' }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

// ── Transport ─────────────────────────────────────────────────────────────────

const TIMEOUT_MS = 90000   // free models can hang; give up and let the caller retry

async function request(body) {
  const headers = await authHeaders()
  const ctrl  = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  let res
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      // Only Authorization + Content-Type: the optional attribution headers
      // (HTTP-Referer, X-Title) can fail OpenRouter's CORS preflight, which
      // makes the browser block the whole request ("Failed to fetch").
      headers,
      body: JSON.stringify({ model: MODEL, ...(PROXY_URL ? PROXY_DEFAULTS : {}), ...body }),
      signal: ctrl.signal,
    })
  } catch (e) {
    // Network/CORS failure or timeout — the browser only says "Failed to fetch"
    console.error(`[ai.js] ${SERVICE} request failed before a response arrived:`, e)
    const err = new Error(e?.name === 'AbortError'
      ? `${SERVICE}: no answer after ${TIMEOUT_MS / 1000} s`
      : `${SERVICE}: ${e?.message || 'network error'} – evtl. in diesem Netzwerk blockiert / may be blocked on this network`)
    err.network = true
    throw err
  } finally { clearTimeout(timer) }
  if (!res.ok) {
    const errBody = await res.text().catch(() => '')
    let detail = ''
    try { detail = JSON.parse(errBody)?.error?.message || '' } catch {}
    console.error(`[ai.js] ${SERVICE} error response:`, res.status, errBody)
    // 401 "User not found" = the key was deleted/revoked (e.g. after it leaked).
    // Through the proxy, its own message (sign-in token, account, proxy key) says it all.
    const hint = res.status === 401 && !PROXY_URL
      ? ' – API-Schlüssel ungültig oder widerrufen / API key invalid or revoked: neuen Schlüssel beim Entsperren unter „Zugangsdaten ändern“ eintragen / enter a new key via “Change access data” when unlocking'
      : ''
    const err = new Error(`${SERVICE} ${res.status}${detail ? `: ${detail}` : ''}${hint}`)
    err.status = res.status
    throw err
  }
  const data = await res.json()
  // Upstream provider failures can arrive as HTTP 200 with an error object
  if (data?.error) {
    console.error('[ai.js] OpenRouter upstream error:', data.error)
    const err = new Error(`OpenRouter: ${data.error.message || 'upstream error'}`)
    err.status = Number(data.error.code) || 502
    throw err
  }
  return data
}

// Assistant text from a response; content can be a string or an array of parts
function messageText(data) {
  const c = data?.choices?.[0]?.message?.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map(p => (typeof p === 'string' ? p : p?.text || '')).join('')
  return ''
}

// Reasoning models sometimes put their thinking inline as <think>…</think>
function stripThinking(s) {
  return String(s || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*?<\/think>/i, '')   // closing tag without an opening one
    .trim()
}

async function callAI(systemPrompt, userContent) {
  const data = await request({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user',   content: userContent  },
    ],
  })
  const content = stripThinking(messageText(data))
  if (!content) {
    console.error('[ai.js] Empty or unexpected OpenRouter response:', data)
    return null
  }
  return content
}

// ── Text helpers ──────────────────────────────────────────────────────────────

export async function improveText(text, lang) {
  if (!text || text.trim().length < 15) return null
  const system = lang === 'de'
    ? 'Du bist ein HR-Profi. Formuliere die folgenden Notizen in klares, professionelles Feedback um. Behalte alle Kernaussagen. Gib NUR den verbesserten Text zurück.'
    : 'You are an HR professional. Rewrite the following notes into clear, professional feedback. Keep all key points. Return ONLY the improved text.'
  return callAI(system, text)
}

export async function generateInterviewQuestions(jobTitle, jobDesc, candidateNotes, lang) {
  const system = lang === 'de'
    ? `HR-Interviewer: Erstelle 9 Interviewfragen für die Position. Mix: 3 fachlich, 3 Verhalten (STAR), 2 Motivation, 1 Kultur. NUR nummerierte Liste – keine Einleitung, keine Kategorie-Überschriften.`
    : `HR interviewer: Create 9 interview questions for this position. Mix: 3 technical, 3 behavioral (STAR), 2 motivation, 1 culture fit. Return ONLY a numbered list – no introduction, no category headers.`
  const ctx = [`Position: ${jobTitle}`, jobDesc ? `Description: ${jobDesc.slice(0,500)}` : '', candidateNotes ? `Candidate: ${candidateNotes.slice(0,400)}` : ''].filter(Boolean).join('\n\n')
  return callAI(system, ctx)
}

// ── CV → candidate fields ─────────────────────────────────────────────────────

export const CANDIDATE_FIELDS = ['firstName','lastName','email','phone','mobile','address','birthday','notes']

// Alternative key names free models like to use (compared lowercase, letters/digits only)
const KEY_ALIASES = {
  firstName: ['firstname','givenname','vorname','first'],
  lastName:  ['lastname','familyname','surname','nachname','last'],
  email:     ['email','mail','emailaddress','emailadresse'],
  phone:     ['phone','telephone','telefon','tel','phonenumber','telefonnummer','festnetz'],
  mobile:    ['mobile','mobil','handy','cell','cellphone','mobilephone','mobilnummer','mobiltelefon'],
  address:   ['address','adresse','anschrift','wohnort','location'],
  birthday:  ['birthday','birthdate','dateofbirth','dob','geburtsdatum','geburtstag'],
  notes:     ['notes','note','notizen','summary','zusammenfassung','ersteindruck','firstimpression'],
}
const keyId = k => String(k).toLowerCase().replace(/[^a-z0-9]/g, '')
const EMPTY_VALUE = /^(n\/?a|null|none|nil|unknown|unbekannt|keine angabe|nicht angegeben|not provided|not available|-+|–|—|\?+)$/i

function toText(v) {
  if (v == null) return ''
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return v.map(toText).filter(Boolean).join(', ')
  if (typeof v === 'object') return Object.values(v).map(toText).filter(Boolean).join(', ')
  return ''
}

// Normalise any common date notation to YYYY-MM-DD (what DateField expects)
function toIsoDate(s) {
  const t = s.trim()
  let y, m, d, mm
  if ((mm = t.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/)))      [, y, m, d] = mm
  else if ((mm = t.match(/^(\d{1,2})[-./ ](\d{1,2})[-./ ](\d{4})$/))) {
    [, d, m, y] = mm
    if (Number(m) > 12 && Number(d) <= 12) [d, m] = [m, d]           // US order
  } else return ''
  const Y = Number(y), M = Number(m), D = Number(d)
  if (Y < 1900 || Y > new Date().getFullYear() || M < 1 || M > 12 || D < 1 || D > 31) return ''
  return `${Y}-${String(M).padStart(2,'0')}-${String(D).padStart(2,'0')}`
}

function findFields(obj) {
  const byId = {}
  for (const [k, v] of Object.entries(obj)) byId[keyId(k)] = v
  const out = {}
  for (const f of CANDIDATE_FIELDS) {
    const hit = KEY_ALIASES[f].find(a => byId[a] !== undefined)
    if (hit) out[f] = toText(byId[hit])
  }
  if (!out.firstName && !out.lastName && byId.name) {   // single "name" field
    const parts = toText(byId.name).split(/\s+/).filter(Boolean)
    if (parts.length > 1) { out.lastName = parts.pop(); out.firstName = parts.join(' ') }
    else if (parts.length === 1) out.lastName = parts[0]
  }
  return out
}

/** Turns whatever the model returned into { firstName, …, notes } with only non-empty strings. */
export function normalizeCandidate(parsed) {
  let obj = parsed
  if (Array.isArray(obj)) obj = obj.find(x => x && typeof x === 'object')
  if (!obj || typeof obj !== 'object') return null

  let found = findFields(obj)
  if (!Object.values(found).some(Boolean)) {
    // wrapped, e.g. { "candidate": { … } }
    const inner = Object.values(obj).find(v => v && typeof v === 'object' && !Array.isArray(v))
    if (inner) found = findFields(inner)
  }

  const result = {}
  for (const f of CANDIDATE_FIELDS) {
    let v = (found[f] || '').trim()
    if (!v || EMPTY_VALUE.test(v)) continue
    if (f === 'email') {
      const m = v.match(/[^\s<>()"',;:]+@[^\s<>()"',;:]+\.[a-z]{2,}/i)
      v = m ? m[0] : ''
    }
    if (f === 'birthday') v = toIsoDate(v)
    if (v) result[f] = v
  }
  return Object.keys(result).length ? result : null
}

// Every balanced {...} block in a string (respects quoted strings)
function* jsonObjectCandidates(s) {
  for (let start = s.indexOf('{'); start !== -1; start = s.indexOf('{', start + 1)) {
    let depth = 0, inStr = false, esc = false
    for (let i = start; i < s.length; i++) {
      const ch = s[i]
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue }
      if (ch === '"') inStr = true
      else if (ch === '{') depth++
      else if (ch === '}' && --depth === 0) { yield s.slice(start, i + 1); break }
    }
  }
}

/** Best candidate object found in a model reply (handles prose, ```json fences, <think> blocks). */
export function parseCandidateReply(raw) {
  const text = stripThinking(raw)
  if (!text) return null
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const sources = [fence?.[1], text].filter(Boolean)
  let best = null, bestCount = 0
  const consider = value => {
    const n = normalizeCandidate(value)
    const count = n ? Object.keys(n).length : 0
    if (count > bestCount) { best = n; bestCount = count }
  }
  for (const src of sources) {
    try { consider(JSON.parse(src.trim())) } catch {}
    if (bestCount) return best
    for (const block of jsonObjectCandidates(src)) {
      try { consider(JSON.parse(block)) } catch {}
    }
    if (bestCount) return best
  }
  return best
}

/**
 * Extract structured candidate data from CV text.
 * Returns { firstName, lastName, email, phone, mobile, address, birthday, notes } (only fields
 * that were found) or throws an Error with a readable message.
 */
export async function extractCandidateInfo(resumeText, lang) {
  const text = String(resumeText || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  if (text.length < 50) return null

  const tpl = '{"firstName":"","lastName":"","email":"","phone":"","mobile":"","address":"","birthday":"","notes":""}'
  const system = lang === 'de'
    ? `Du extrahierst Kandidatendaten aus einem Lebenslauf. Antworte AUSSCHLIESSLICH mit einem JSON-Objekt in genau dieser Form (kein Markdown, keine Erklärung): ${tpl}
Regeln: Unbekannte Felder als "" lassen. phone = Festnetz bzw. einzige Telefonnummer, mobile = Mobilnummer. birthday im Format YYYY-MM-DD. address = Straße, PLZ Ort. notes = professioneller Ersteindruck in 3-4 Sätzen auf Deutsch.`
    : `You extract candidate data from a resume. Reply ONLY with a JSON object in exactly this shape (no markdown, no explanation): ${tpl}
Rules: leave unknown fields as "". phone = landline or the only phone number, mobile = mobile number. birthday as YYYY-MM-DD. address = street, ZIP city. notes = professional first impression in 3-4 sentences in English.`
  const messages = [
    { role: 'system', content: system },
    { role: 'user',   content: text.slice(0, 8000) },
  ]

  // The free router picks a random model per call, so a bad answer is worth one or two retries.
  let jsonMode  = true      // ask for JSON mode; dropped if the router can't serve it or the call fails
  let lastError = null
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const data = await request(jsonMode
        ? { messages, temperature: 0, response_format: { type: 'json_object' } }
        : { messages })                                     // same shape as the other AI calls
      const msg    = data?.choices?.[0]?.message
      const result = parseCandidateReply(messageText(data))
                  || (typeof msg?.reasoning === 'string' ? parseCandidateReply(msg.reasoning) : null)
      if (result) return result
      console.warn(`[ai.js] extractCandidateInfo attempt ${attempt}: no usable fields (model: ${data?.model}). Raw response:`, messageText(data))
      lastError = new Error(lang === 'de' ? 'KI-Antwort enthielt keine verwertbaren Daten' : 'AI response contained no usable data')
    } catch (e) {
      lastError = e
      if (jsonMode && (e.network || [400, 404, 422].includes(e.status))) { jsonMode = false; attempt--; continue }
      if ([401, 402, 403].includes(e.status)) throw e        // key / credit problems: retrying won't help
      await sleep(1500 * attempt)                             // 429, 5xx, network
    }
  }
  throw lastError
}

// ── Interview feedback → rating suggestion ────────────────────────────────────

/** First JSON object in a reply with a 1–5 rating → { rating, reason } (or null). */
export function parseRatingReply(raw) {
  const text = stripThinking(raw)
  if (!text) return null
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  for (const src of [fence?.[1], text].filter(Boolean)) {
    for (const block of [src.trim(), ...jsonObjectCandidates(src)]) {
      let obj
      try { obj = JSON.parse(block) } catch { continue }
      if (!obj || typeof obj !== 'object') continue
      const byId = {}
      for (const [k, v] of Object.entries(obj)) byId[keyId(k)] = v
      const rating = Math.round(Number(byId.rating ?? byId.score ?? byId.bewertung ?? byId.stars))
      if (rating >= 1 && rating <= 5) {
        return { rating, reason: toText(byId.reason ?? byId.begruendung ?? byId.begrndung ?? byId.justification ?? byId.explanation) }
      }
    }
  }
  return null
}

/**
 * Suggest a 1–5 rating from an interview's "Feedback & Notes".
 * Returns { rating, reason } or throws an Error with a readable message.
 * The caller shows it as a proposal; nothing is applied automatically.
 */
export async function suggestInterviewRating({ feedback, interviewType, jobTitle }, lang) {
  const text = String(feedback || '').trim()
  if (text.length < 15) return null
  const system = lang === 'de'
    ? `Du bist ein erfahrener HR-Interviewer. Bewerte den Kandidaten ausschließlich anhand des Gesprächsfeedbacks auf einer Skala von 1 bis 5 (1 = klar ungeeignet, 2 = eher schwach, 3 = solide/gemischt, 4 = stark, 5 = herausragend). Erfinde nichts, was nicht im Feedback steht; bei wenig Information eher zur Mitte tendieren.
Antworte AUSSCHLIESSLICH mit einem JSON-Objekt (kein Markdown): {"rating":3,"reason":"Begründung in 1-2 Sätzen auf Deutsch"}`
    : `You are an experienced HR interviewer. Rate the candidate solely from the interview feedback on a 1 to 5 scale (1 = clearly unsuitable, 2 = rather weak, 3 = solid/mixed, 4 = strong, 5 = outstanding). Don't invent anything that isn't in the feedback; with little information, lean towards the middle.
Reply ONLY with a JSON object (no markdown): {"rating":3,"reason":"1-2 sentence justification in English"}`
  const ctx = [
    jobTitle      ? `Position: ${jobTitle}` : '',
    interviewType ? `Interview: ${interviewType}` : '',
    `Feedback:\n${text.slice(0, 6000)}`,
  ].filter(Boolean).join('\n')
  const messages = [{ role: 'system', content: system }, { role: 'user', content: ctx }]

  let lastError = null
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const data   = await request({ messages })
      const result = parseRatingReply(messageText(data))
      if (result) return result
      console.warn(`[ai.js] suggestInterviewRating attempt ${attempt}: no rating found. Raw response:`, messageText(data))
      lastError = new Error(lang === 'de' ? 'KI-Antwort enthielt keine Bewertung' : 'AI response contained no rating')
    } catch (e) {
      lastError = e
      if ([401, 402, 403].includes(e.status)) throw e
      await sleep(1500 * attempt)
    }
  }
  throw lastError
}
