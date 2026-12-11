// src/lib/peopleOs.js
// "Send to PeopleOS": hands a selected candidate over to PeopleOS (Max's people-leader app) as a
// new direct report. Only personal details, the photo and the CV go over; interviews, ratings,
// recruiting notes and questions stay in RecruitOS.
//
// PeopleOS has no backend either: it keeps every collection as one CryptoJS-AES encrypted JSON
// file in its own private data repo (default HenryAI-stack/people-os-data), passphrase =
// PeopleOS's VITE_ENCRYPTION_SECRET. So RecruitOS writes straight into that repo, encrypted
// with PeopleOS's secret, before anything leaves the browser:
//   - direct-reports.json  the person record (whole file re-written, like PeopleOS's own upsert)
//   - cvs/<personId>.bin    the CV, binary: raw bytes of CryptoJS's OpenSSL output
//                           ("Salted__" + salt + AES-256-CBC ciphertext) of
//                           [u32 header length][UTF-8 JSON {filename, mimeType}][file bytes]
// PeopleOS reads that CV format in its src/lib/cv.js — change both together.
//
// Config (data/settings.enc → peopleOs): { owner, repo, branch, secret, token }. The secret and
// the optional token are only ever stored encrypted with RecruitOS's data key. Without a token
// of its own, the GitHub token from the vault is used (it then needs Contents read/write on the
// PeopleOS data repo too).

import { getGithubToken } from './session.js'
import { loadResume } from './resume.js'
import { bytesToBase64 } from './crypto.js'

export const PEOPLE_OS_DEFAULTS = { owner: 'HenryAI-stack', repo: 'people-os-data', branch: 'main' }
const PEOPLE_FILE = 'direct-reports.json'
const cvPath = personId => `cvs/${personId}.bin`

let cryptoJs = null
async function CJ() {
  if (!cryptoJs) cryptoJs = (await import('crypto-js')).default   // own chunk, only loaded when used
  return cryptoJs
}

/** Settings → normalized config with defaults. */
export function peopleOsConfig(settings) {
  const p = settings?.peopleOs || {}
  return {
    owner:  (p.owner  || PEOPLE_OS_DEFAULTS.owner).trim(),
    repo:   (p.repo   || PEOPLE_OS_DEFAULTS.repo).trim(),
    branch: (p.branch || PEOPLE_OS_DEFAULTS.branch).trim(),
    secret: p.secret || '',
    token:  (p.token  || '').trim(),
  }
}

export const isPeopleOsReady = settings => !!peopleOsConfig(settings).secret

// ── GitHub (PeopleOS data repo) ───────────────────────────────────────────────

function ghClient(cfg) {
  const token = cfg.token || getGithubToken()
  if (!token) throw new Error('GitHub: locked (no token)')
  const repoUrl = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}`
  const url = path => `${repoUrl}/contents/${path}`
  const hdr = (accept = 'application/vnd.github+json') => ({ Authorization: `token ${token}`, Accept: accept, 'Content-Type': 'application/json' })
  const repoName = `${cfg.owner}/${cfg.repo}`

  async function call(u, opts) {
    try { return await fetch(u, { cache: 'no-store', ...opts }) }
    catch (e) { throw new Error(`GitHub: ${e?.message || 'network error'}`) }
  }
  async function fail(res, what) {
    let detail = ''
    try { detail = (await res.json())?.message || '' } catch {}
    const hint = res.status === 401 ? ' – token invalid'
               : res.status === 403 || res.status === 404 ? ` – no access to ${repoName}?`
               : ''
    const err = new Error(`GitHub ${what} ${res.status}${hint}${detail ? `: ${detail}` : ''}`)
    err.status = res.status
    return err
  }

  return {
    repoName,
    async repo() {
      const res = await call(repoUrl, { headers: hdr() })
      if (!res.ok) throw await fail(res, 'repo')
      return res.json()
    },
    async sha(path) {
      const res = await call(`${url(path)}?ref=${encodeURIComponent(cfg.branch)}`, { headers: hdr('application/vnd.github.object+json') })
      if (res.status === 404) return null
      if (!res.ok) throw await fail(res, 'read')
      return (await res.json()).sha || null
    },
    /** { text, sha } or null; any size (raw media type). */
    async readText(path) {
      const sha = await this.sha(path)
      if (!sha) return null
      const res = await call(`${url(path)}?ref=${encodeURIComponent(cfg.branch)}`, { headers: hdr('application/vnd.github.raw+json') })
      if (!res.ok) throw await fail(res, 'read')
      return { text: (await res.text()).trim(), sha }
    },
    /** PUT with base64 content. 409/5xx → retry with a fresh sha, unless `strictSha` (caller re-merges). */
    async put(path, b64, sha, message, { strictSha = false } = {}) {
      for (let attempt = 1; ; attempt++) {
        const body = JSON.stringify({ message, content: b64, branch: cfg.branch, ...(sha ? { sha } : {}) })
        const res = await call(url(path), { method: 'PUT', headers: hdr(), body })
        if (res.ok) return
        const retriable = res.status >= 500 || (res.status === 409 && !strictSha)
        if (!retriable || attempt >= 4) throw await fail(res, 'write')
        await new Promise(r => setTimeout(r, 1000 * attempt))
        sha = await this.sha(path)
      }
    },
  }
}

// ── PeopleOS's encryption (crypto-js, passphrase mode — same as PeopleOS's crypto.js) ──

async function decryptJson(ciphertext, secret) {
  const C = await CJ()
  let json = ''
  try { json = C.AES.decrypt(ciphertext, secret).toString(C.enc.Utf8) } catch { json = '' }
  if (!json) throw new Error('WRONG_SECRET')
  try { return JSON.parse(json) } catch { throw new Error('WRONG_SECRET') }
}

async function encryptJson(data, secret) {
  const C = await CJ()
  return C.AES.encrypt(JSON.stringify(data), secret).toString()
}

/** Base64 of the raw OpenSSL-format bytes (= CryptoJS's own toString()), ready for the Contents API. */
async function encryptCv(bytes, filename, mimeType, secret) {
  const C = await CJ()
  const head  = new TextEncoder().encode(JSON.stringify({ filename, mimeType }))
  const plain = new Uint8Array(4 + head.length + bytes.length)
  new DataView(plain.buffer).setUint32(0, head.length)
  plain.set(head, 4)
  plain.set(bytes, 4 + head.length)
  return C.AES.encrypt(C.lib.WordArray.create(plain), secret).toString()
}

const toB64Utf8 = str => bytesToBase64(new TextEncoder().encode(str))

/** Reads + decrypts direct-reports.json → { people, sha }. Throws WRONG_SECRET if it can't be decrypted. */
async function readPeople(gh, secret) {
  const file = await gh.readText(PEOPLE_FILE)
  if (!file) return { people: [], sha: null }
  // The stored text is CryptoJS's base64 ciphertext (PeopleOS writes btoa(utf8(ciphertext)))
  const data = await decryptJson(file.text, secret)
  if (!Array.isArray(data)) throw new Error('WRONG_SECRET')
  return { people: data, sha: file.sha }
}

/** Settings → "Test": checks access + secret. Returns { repoName, isPrivate, count, canWrite }. */
export async function testPeopleOs(cfg) {
  if (!cfg.secret) throw new Error('NO_SECRET')
  const gh = ghClient(cfg)
  const repo = await gh.repo()
  const { people } = await readPeople(gh, cfg.secret)
  return {
    repoName: gh.repoName,
    isPrivate: !!repo.private,
    canWrite: repo.permissions ? !!repo.permissions.push : null,
    count: people.filter(p => p.status !== 'archived').length,
  }
}

// ── Mapping ───────────────────────────────────────────────────────────────────

const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword' }
const mimeOf = name => MIME[(name || '').split('.').pop().toLowerCase()] || 'application/octet-stream'

/** PeopleOS shows photos at ≤64px and stores them as 200px JPEG data URLs — match that. */
function shrinkPhoto(dataUrl, maxPx = 200) {
  if (!dataUrl) return Promise.resolve('')
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => {
      const size = Math.min(img.width, img.height)
      if (!size) return resolve(dataUrl)
      const out = Math.min(maxPx, size)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = out
      canvas.getContext('2d').drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, out, out)
      resolve(canvas.toDataURL('image/jpeg', 0.82))
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

/** The personal details that go over. Nothing from interviews, notes or ratings. */
export function personalDetails(candidate, job) {
  return {
    name:     `${candidate.firstName || ''} ${candidate.lastName || ''}`.trim(),
    email:    candidate.email || '',
    phone:    candidate.phone || '',
    mobile:   candidate.mobile || '',
    address:  candidate.address || '',
    birthday: candidate.birthday || '',
    role:     job?.title || '',
    team:     job?.dept || '',
    location: job?.location || '',
  }
}

// ── Send ──────────────────────────────────────────────────────────────────────

/**
 * Creates (or, if sent before, updates) the person in PeopleOS. Re-sending overwrites only the
 * transferred fields that have a value; everything edited in PeopleOS (start date, status,
 * level, notes, …) stays. `onStep('read'|'cv'|'person')` reports progress.
 * Returns { personId, created, cv: bool }.
 */
export async function sendToPeopleOs({ candidate, job, cfg, onStep = () => {} }) {
  if (!cfg.secret) throw new Error('NO_SECRET')
  const gh = ghClient(cfg)

  onStep('read')
  let { people, sha } = await readPeople(gh, cfg.secret)   // aborts on a wrong secret before any write
  const findExisting = list => list.find(p => p.recruitCandidateId === candidate.id)
    || (candidate.peopleOs?.personId ? list.find(p => p.id === candidate.peopleOs.personId) : null)
  const existing = findExisting(people)
  const personId = existing?.id || crypto.randomUUID()

  // CV first: a person record must never point at a CV that isn't there
  let cv = existing?.cv || null
  if (candidate.hasResume) {
    onStep('cv')
    const resume = await loadResume(candidate.id)
    if (resume) {
      const filename = resume.filename || candidate.resumeName || 'CV.pdf'
      const mimeType = mimeOf(filename)
      const path = cvPath(personId)
      const b64 = await encryptCv(resume.bytes, filename, mimeType, cfg.secret)
      await gh.put(path, b64, await gh.sha(path), `chore: CV for ${personId} from RecruitOS`)
      cv = { path, filename, mimeType, size: resume.bytes.length }
    }
  }

  onStep('person')
  const details = personalDetails(candidate, job)
  const photo = await shrinkPhoto(candidate.photo)
  const now = new Date().toISOString()
  const transferred = {
    ...details,
    ...(photo ? { photo } : {}),
    ...(cv ? { cv } : {}),
    source: 'recruit-os',
    recruitCandidateId: candidate.id,
    importedFromRecruitOsAt: now,
  }

  // Merge into a fresh copy on every attempt: PeopleOS may have written in between (409)
  for (let attempt = 1; ; attempt++) {
    const current = findExisting(people)
    let record
    if (current) {
      const filled = Object.fromEntries(Object.entries(transferred).filter(([, v]) => v !== ''))
      record = { ...current, ...filled, id: current.id, updatedAt: now }
    } else {
      record = {
        startDate: '', level: '', status: 'active', personalNumber: '', notes: '', photo: '',
        ...transferred, id: personId, createdAt: now, updatedAt: now,
      }
    }
    const next = [...people.filter(p => p.id !== record.id), record]
    try {
      await gh.put(PEOPLE_FILE, toB64Utf8(await encryptJson(next, cfg.secret)), sha,
        `chore: upsert ${record.id} in ${PEOPLE_FILE} (from RecruitOS)`, { strictSha: true })
      return { personId: record.id, created: !current, cv: !!cv }
    } catch (e) {
      if (e.status !== 409 || attempt >= 3) throw e
      ;({ people, sha } = await readPeople(gh, cfg.secret))
    }
  }
}
