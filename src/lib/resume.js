// src/lib/resume.js
// Resume storage (encrypted in GitHub) + text extraction (PDF / DOCX).

import { encrypt, decrypt } from './crypto.js'

const OWNER   = import.meta.env.VITE_GITHUB_OWNER
const REPO    = import.meta.env.VITE_GITHUB_REPO
const TOKEN   = import.meta.env.VITE_GITHUB_TOKEN
const BASE    = `https://api.github.com/repos/${OWNER}/${REPO}/contents/data/resumes`
const HEADERS = {
  Authorization: `token ${TOKEN}`,
  'Content-Type': 'application/json',
  Accept: 'application/vnd.github.v3+json',
}

// ── GitHub helpers ────────────────────────────────────────────────────────────
// Name the service in network errors — the browser only says "Failed to fetch"
async function ghFetch(url, opts) {
  try { return await fetch(url, opts) }
  catch (e) { console.error('[resume.js] GitHub request failed:', url, e); throw new Error(`GitHub: ${e?.message || 'network error'}`) }
}

// cache:'no-store' — the GitHub API is browser-cached for 60 s, which otherwise
// returns the previous CV (and a stale sha → 409) right after an upload/replace.

/** File metadata (sha + inline content for files ≤ 1 MB). */
async function ghMeta(path) {
  const res = await ghFetch(`${BASE}/${path}`, {
    headers: { ...HEADERS, Accept: 'application/vnd.github.object+json' },
    cache: 'no-store',
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`GitHub ${res.status}`)
  return res.json()
}

async function ghGet(path) {
  const meta = await ghMeta(path)
  if (!meta) return { content: null, sha: null }
  if (meta.encoding === 'base64' && meta.content) {
    return { content: atob(meta.content.replace(/\n/g, '')), sha: meta.sha }
  }
  // Files > 1 MB (CVs over ~550 KB once encrypted) come back without content
  // from the JSON API — download them via the raw media type instead.
  const res = await ghFetch(`${BASE}/${path}`, {
    headers: { ...HEADERS, Accept: 'application/vnd.github.raw+json' },
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`GitHub ${res.status}`)
  return { content: (await res.text()).trim(), sha: meta.sha }
}

async function ghPut(path, content, sha) {
  const res = await ghFetch(`${BASE}/${path}`, {
    method: 'PUT',
    headers: HEADERS,
    body: JSON.stringify({ message: `resume ${path}`, content: btoa(content), ...(sha ? { sha } : {}) }),
  })
  if (!res.ok) throw new Error(`GitHub write ${res.status}`)
}

async function ghDelete(path, sha) {
  const res = await ghFetch(`${BASE}/${path}`, {
    method: 'DELETE',
    headers: HEADERS,
    body: JSON.stringify({ message: `delete resume ${path}`, sha }),
  })
  if (!res.ok && res.status !== 404) throw new Error(`GitHub delete ${res.status}`)
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Encrypt and save resume to GitHub. Returns nothing. */
export async function saveResume(candidateId, fileBuffer, filename) {
  // Convert to base64 in chunks — spreading millions of bytes at once
  // causes "Maximum call stack size exceeded" for large files.
  const bytes  = new Uint8Array(fileBuffer)
  const CHUNK  = 8192
  let binary   = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  const b64     = btoa(binary)
  const payload = await encrypt({ filename, data: b64 })
  const meta    = await ghMeta(`${candidateId}.enc`)   // only the sha is needed here
  await ghPut(`${candidateId}.enc`, payload, meta?.sha)
}

/** Load and decrypt resume. Returns { filename, data: Uint8Array } or null. */
export async function loadResume(candidateId) {
  const { content } = await ghGet(`${candidateId}.enc`)
  if (!content) return null
  const { filename, data } = await decrypt(content)
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0))
  return { filename, bytes }
}

/** Delete resume from GitHub. */
export async function deleteResume(candidateId) {
  const meta = await ghMeta(`${candidateId}.enc`)
  if (meta?.sha) await ghDelete(`${candidateId}.enc`, meta.sha)
}

// ── Text extraction ───────────────────────────────────────────────────────────

/** Extract plain text from a File object (PDF or DOCX). */
export async function extractText(file) {
  const ext = file.name.split('.').pop().toLowerCase()
  if (ext === 'pdf')  return extractFromPDF(file)
  if (ext === 'docx') return extractFromDOCX(file)
  throw new Error('Unsupported file type. Please use PDF or DOCX.')
}

async function extractFromPDF(file) {
  let pdfjsLib
  try {
    const mod = await import('pdfjs-dist')
    pdfjsLib = mod.getDocument ? mod
             : mod.default?.getDocument ? mod.default
             : mod.default?.default?.getDocument ? mod.default.default
             : null
    if (!pdfjsLib) throw new Error('pdfjs-dist: getDocument not found in module')
  } catch (e) {
    console.error('[resume.js] Failed to load pdfjs-dist:', e)
    throw new Error(`PDF library load error: ${e.message}`)
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url
  ).href

  const buffer = await file.arrayBuffer()
  const pdf    = await pdfjsLib.getDocument({ data: buffer }).promise
  const pages  = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const page    = await pdf.getPage(i)
    const content = await page.getTextContent()
    pages.push(content.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join(''))
  }
  pdf.destroy()
  return pages.join('\n')
}

async function extractFromDOCX(file) {
  let mammoth
  try {
    const mod = await import('mammoth')
    mammoth = mod.extractRawText ? mod
            : mod.default?.extractRawText ? mod.default
            : mod.default?.default?.extractRawText ? mod.default.default
            : null
    if (!mammoth) throw new Error('mammoth: extractRawText not found in module')
  } catch (e) {
    console.error('[resume.js] Failed to load mammoth:', e)
    throw new Error(`DOCX library load error: ${e.message}`)
  }

  const buffer = await file.arrayBuffer()
  const result = await mammoth.extractRawText({ arrayBuffer: buffer })
  return result.value
}
