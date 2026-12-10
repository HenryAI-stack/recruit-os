// src/lib/github-api.js
// Thin GitHub Contents API client for the private data repo. Paths are relative to data/.
// The token comes from the unlocked session, never from the build.

import { getGithubToken } from './session.js'

const OWNER = import.meta.env.VITE_GITHUB_OWNER   // your GitHub username
const REPO  = import.meta.env.VITE_GITHUB_REPO    // private data repo, e.g. "recruit-os-data"
const BASE  = `https://api.github.com/repos/${OWNER}/${REPO}/contents/data`

function headers(accept = 'application/vnd.github.v3+json', token = getGithubToken()) {
  if (!token) throw new Error('GitHub: locked (no token)')
  return { Authorization: `token ${token}`, 'Content-Type': 'application/json', Accept: accept }
}

// Name the service in network errors — the browser only says "Failed to fetch"
async function ghFetch(url, opts) {
  try { return await fetch(url, opts) }
  catch (e) { console.error('[github-api] GitHub request failed:', url, e); throw new Error(`GitHub: ${e?.message || 'network error'}`) }
}

function ghError(res, what) {
  const hint = res.status === 401 ? ' (Token ungültig / token invalid)'
             : res.status === 403 || res.status === 404 ? ' (kein Zugriff auf Daten-Repo? / no access to data repo?)'
             : ''
  const err = new Error(`GitHub ${what} ${res.status}${hint}`)
  err.status = res.status
  return err
}

/** Check the token can read the data repo. Throws a readable error otherwise. */
export async function checkAccess(token) {
  const res = await ghFetch(`https://api.github.com/repos/${OWNER}/${REPO}`, { headers: headers(undefined, token), cache: 'no-store' })
  if (!res.ok) throw ghError(res, 'repo')
}

// cache:'no-store' — GitHub API responses are browser-cached for 60 s. Without it,
// two saves within a minute read a stale sha and the second PUT fails with 409.

/** File metadata (sha + inline content for files ≤ 1 MB), or null if missing. */
export async function ghMeta(path) {
  const res = await ghFetch(`${BASE}/${path}`, { headers: headers('application/vnd.github.object+json'), cache: 'no-store' })
  if (res.status === 404) return null
  if (!res.ok) throw ghError(res, 'read')
  return res.json()
}

/** { content, sha } — content is the stored text, or null if the file doesn't exist. */
export async function ghGet(path) {
  const meta = await ghMeta(path)
  if (!meta) return { content: null, sha: null }
  if (meta.encoding === 'base64' && meta.content) {
    return { content: atob(meta.content.replace(/\n/g, '')), sha: meta.sha }
  }
  // Files > 1 MB come back without content from the JSON API — use the raw media type
  const res = await ghFetch(`${BASE}/${path}`, { headers: headers('application/vnd.github.raw+json'), cache: 'no-store' })
  if (!res.ok) throw ghError(res, 'read')
  return { content: (await res.text()).trim(), sha: meta.sha }
}

export async function ghPut(path, content, sha, message = `update ${path}`) {
  const res = await ghFetch(`${BASE}/${path}`, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify({ message, content: btoa(content), ...(sha ? { sha } : {}) }),
  })
  if (!res.ok) throw ghError(res, 'write')
}

export async function ghDelete(path, sha, message = `delete ${path}`) {
  const res = await ghFetch(`${BASE}/${path}`, { method: 'DELETE', headers: headers(), body: JSON.stringify({ message, sha }) })
  if (!res.ok && res.status !== 404) throw ghError(res, 'delete')
}

/** File names in a folder under data/ ([] if the folder doesn't exist). */
export async function ghList(dir) {
  const res = await ghFetch(`${BASE}/${dir}`, { headers: headers(), cache: 'no-store' })
  if (res.status === 404) return []
  if (!res.ok) throw ghError(res, 'list')
  const items = await res.json()
  return Array.isArray(items) ? items.filter(i => i.type === 'file').map(i => i.name) : []
}
