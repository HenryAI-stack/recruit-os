// src/lib/resume.js
// Resume storage (encrypted in GitHub) + text extraction (PDF / DOCX).

import { decrypt, encryptBytes, decryptBytes, bytesToBase64 } from './crypto.js'
import { ghMeta, ghGetBytes, ghPutBase64, ghDelete as ghDeleteData } from './github-api.js'

// Resumes live in data/resumes/<candidateId>.enc in the private data repo.
//
// Format (since Dec 2026): binary "ROS1" + AES-GCM(iv + ciphertext) of
//   [4-byte name length][UTF-8 filename][file bytes]
// Older resumes are text: base64 of AES-GCM(JSON {filename, data: base64 file}). That nested
// base64 made the upload ~2.4× the file size and GitHub's Contents API answered large ones with
// 500. The binary format uploads ~1.33× the file size. Both formats are read.
const MAGIC = [0x52, 0x4f, 0x53, 0x31]   // "ROS1"
const file  = id => `resumes/${id}.enc`

// ── Public API ────────────────────────────────────────────────────────────────

/** Encrypt and save resume to GitHub. Returns nothing. */
export async function saveResume(candidateId, fileBuffer, filename) {
  const bytes = new Uint8Array(fileBuffer)
  const name  = new TextEncoder().encode(filename || 'resume')
  const plain = new Uint8Array(4 + name.length + bytes.length)
  new DataView(plain.buffer).setUint32(0, name.length)
  plain.set(name, 4)
  plain.set(bytes, 4 + name.length)
  const sealed = await encryptBytes(plain)
  const out    = new Uint8Array(MAGIC.length + sealed.length)
  out.set(MAGIC, 0)
  out.set(sealed, MAGIC.length)
  const meta = await ghMeta(file(candidateId))   // only the sha is needed here
  await ghPutBase64(file(candidateId), bytesToBase64(out), meta?.sha, `resume ${candidateId}.enc`)
}

/** Load and decrypt resume. Returns { filename, bytes: Uint8Array } or null. */
export async function loadResume(candidateId) {
  const raw = await ghGetBytes(file(candidateId))
  if (!raw || !raw.length) return null
  if (MAGIC.every((b, i) => raw[i] === b)) {
    const plain   = await decryptBytes(raw.subarray(MAGIC.length))
    const nameLen = new DataView(plain.buffer, plain.byteOffset).getUint32(0)
    const filename = new TextDecoder().decode(plain.subarray(4, 4 + nameLen))
    return { filename, bytes: plain.subarray(4 + nameLen) }
  }
  // Legacy text format
  const { filename, data } = await decrypt(new TextDecoder().decode(raw).trim())
  const bin   = atob(data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return { filename, bytes }
}

/** Delete resume from GitHub. */
export async function deleteResume(candidateId) {
  const meta = await ghMeta(file(candidateId))
  if (meta?.sha) await ghDeleteData(file(candidateId), meta.sha, `delete resume ${candidateId}.enc`)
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
