// src/lib/github-storage.js
// Uses the GitHub Contents API to store encrypted JSON files in a private repo.
// This replaces a traditional database — no backend server needed.

import { encrypt, decrypt } from './crypto.js'

const OWNER = import.meta.env.VITE_GITHUB_OWNER   // your GitHub username
const REPO  = import.meta.env.VITE_GITHUB_REPO    // private repo name, e.g. "recruit-os-data"
const TOKEN = import.meta.env.VITE_GITHUB_TOKEN   // Personal Access Token (repo scope)

const BASE = `https://api.github.com/repos/${OWNER}/${REPO}/contents/data`
const HEADERS = {
  Authorization: `token ${TOKEN}`,
  'Content-Type': 'application/json',
  Accept: 'application/vnd.github.v3+json',
}

// ── Internal helpers ──────────────────────────────────────────────────────────

// Name the service in network errors — the browser only says "Failed to fetch"
async function ghFetch(url, opts) {
  try { return await fetch(url, opts) }
  catch (e) { console.error('[github-storage] GitHub request failed:', url, e); throw new Error(`GitHub: ${e?.message || 'network error'}`) }
}

// cache:'no-store' — GitHub API responses are browser-cached for 60 s. Without it,
// two saves within a minute read a stale sha and the second PUT fails with 409.
async function getFile(filename) {
  const res = await ghFetch(`${BASE}/${filename}`, {
    headers: { ...HEADERS, Accept: 'application/vnd.github.object+json' },
    cache: 'no-store',
  })
  if (res.status === 404) return { content: null, sha: null }
  if (!res.ok) throw new Error(`GitHub API error: ${res.status}`)
  const json = await res.json()
  // GitHub returns base64-encoded file content (only for files ≤ 1 MB)
  if (json.encoding === 'base64' && json.content) {
    return { content: atob(json.content.replace(/\n/g, '')), sha: json.sha }
  }
  // Files > 1 MB (e.g. candidates.enc with many photos) need the raw media type
  const rawRes = await ghFetch(`${BASE}/${filename}`, {
    headers: { ...HEADERS, Accept: 'application/vnd.github.raw+json' },
    cache: 'no-store',
  })
  if (!rawRes.ok) throw new Error(`GitHub API error: ${rawRes.status}`)
  return { content: (await rawRes.text()).trim(), sha: json.sha }
}

async function putFile(filename, encryptedContent, sha) {
  const body = {
    message: `update ${filename}`,
    content: btoa(encryptedContent),
    ...(sha ? { sha } : {}),
  }
  const res = await ghFetch(`${BASE}/${filename}`, {
    method: 'PUT',
    headers: HEADERS,
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`GitHub write error: ${res.status}`)
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Load a collection (e.g. 'jobs', 'candidates', 'interviews').
 * Returns the decrypted array, or [] if the file doesn't exist yet.
 */
export async function loadCollection(name) {
  try {
    const { content } = await getFile(`${name}.enc`)
    if (!content) return []
    return await decrypt(content)
  } catch {
    return []
  }
}

/**
 * Save an entire collection back to GitHub as an encrypted file.
 */
export async function saveCollection(name, data) {
  const { sha } = await getFile(`${name}.enc`)
  const encrypted = await encrypt(data)
  await putFile(`${name}.enc`, encrypted, sha)
}
