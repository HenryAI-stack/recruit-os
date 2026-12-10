// src/lib/github-storage.js
// Uses the GitHub Contents API to store encrypted JSON files in a private repo.
// This replaces a traditional database — no backend server needed.

import { encrypt, decrypt, encryptWith, decryptWith } from './crypto.js'
import { ghGet, ghPut } from './github-api.js'

export const COLLECTIONS = ['jobs', 'candidates', 'interviews', 'archives', 'notes']

/**
 * Load a collection (e.g. 'jobs', 'candidates', 'interviews').
 * Returns the decrypted array, or [] if the file doesn't exist yet.
 * Any other failure (network, wrong key) THROWS — returning [] there would let the
 * next save overwrite the real data with an empty list.
 */
export async function loadCollection(name) {
  const { content } = await ghGet(`${name}.enc`)
  if (!content) return []
  return await decrypt(content)
}

/**
 * Save an entire collection back to GitHub as an encrypted file.
 */
export async function saveCollection(name, data) {
  const { sha } = await ghGet(`${name}.enc`)
  const encrypted = await encrypt(data)
  await ghPut(`${name}.enc`, encrypted, sha, `update ${name}.enc`)
}

// ── Passphrase check file ─────────────────────────────────────────────────────
// data/meta.enc holds a small object encrypted with the v2 (passphrase) key. If it
// decrypts, the passphrase is right; if it's missing, the repo is new or still on v1.

const META = 'meta.enc'
const META_MARK = 'recruit-os'

/** 'ok' | 'wrong' | 'missing' */
export async function checkMeta(dataKey) {
  const { content } = await ghGet(META)
  if (!content) return 'missing'
  try {
    const m = await decryptWith(dataKey, content)
    return m?.app === META_MARK ? 'ok' : 'wrong'
  } catch { return 'wrong' }
}

export async function writeMeta(dataKey) {
  const { sha } = await ghGet(META)
  await ghPut(META, await encryptWith(dataKey, { app: META_MARK, version: 2, createdAt: new Date().toISOString() }), sha, 'update meta.enc')
}
