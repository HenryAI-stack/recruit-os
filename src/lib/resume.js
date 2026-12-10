// src/lib/resume.js
// Resume storage (encrypted in GitHub) + text extraction (PDF / DOCX).

import { encrypt, decrypt } from './crypto.js'
import { ghMeta, ghGet as ghGetData, ghPut as ghPutData, ghDelete as ghDeleteData } from './github-api.js'

// Resumes live in data/resumes/<candidateId>.enc in the private data repo
const ghGet    = path               => ghGetData(`resumes/${path}`)
const ghPut    = (path, content, sha) => ghPutData(`resumes/${path}`, content, sha, `resume ${path}`)
const ghDelete = (path, sha)        => ghDeleteData(`resumes/${path}`, sha, `delete resume ${path}`)
const ghMetaR  = path               => ghMeta(`resumes/${path}`)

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
  const meta    = await ghMetaR(`${candidateId}.enc`)   // only the sha is needed here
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
  const meta = await ghMetaR(`${candidateId}.enc`)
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
