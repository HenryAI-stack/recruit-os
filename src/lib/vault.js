// src/lib/vault.js
// Central key vault: the GitHub token + OpenRouter key, encrypted with the passphrase,
// stored as public/vault.json in the app repo and served by GitHub Pages.
//
// The file is public, so its strength rests on the passphrase and the KDF cost:
// PBKDF2-SHA256 with 2,000,000 iterations and a random salt (WebCrypto has no Argon2).

import { deriveKey, encryptWith, decryptWith } from './crypto.js'

export const VAULT_ITERATIONS = 2000000
export const OWNER    = import.meta.env.VITE_GITHUB_OWNER
// App repo name from the Pages base path ("/recruit-os/" → "recruit-os")
export const APP_REPO = (import.meta.env.BASE_URL || '/').split('/').filter(Boolean)[0] || ''
const VAULT_PATH = 'public/vault.json'
const VAULT_URL  = `${import.meta.env.BASE_URL || '/'}vault.json`

const b64   = bytes => btoa(String.fromCharCode(...bytes))          // salt only: 16 bytes
const unb64 = s     => Uint8Array.from(atob(s), c => c.charCodeAt(0))

function isVault(v) { return v?.v === 1 && typeof v.salt === 'string' && typeof v.blob === 'string' && v.iterations > 0 }

/** The deployed vault, or null if none has been set up yet. */
export async function fetchVault() {
  let res
  try { res = await fetch(`${VAULT_URL}?t=${Date.now()}`, { cache: 'no-store' }) }
  catch (e) { throw new Error(`vault.json: ${e?.message || 'network error'}`) }
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`vault.json: HTTP ${res.status}`)
  try { const v = await res.json(); return isVault(v) ? v : null } catch { return null }
}

/** { token, openrouterKey } — throws on a wrong passphrase. */
export async function openVault(vault, passphrase) {
  const key = await deriveKey(passphrase, unb64(vault.salt), vault.iterations)
  return decryptWith(key, vault.blob)
}

export async function sealVault(passphrase, creds) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key  = await deriveKey(passphrase, salt, VAULT_ITERATIONS)
  return {
    v: 1, kdf: 'PBKDF2-SHA256', iterations: VAULT_ITERATIONS, salt: b64(salt),
    blob: await encryptWith(key, { token: creds.token, openrouterKey: creds.openrouterKey || '' }),
    updatedAt: new Date().toISOString(),
  }
}

/**
 * Commit the vault to the app repo (public/vault.json). The push redeploys the site,
 * so other devices see it after ~2 minutes. Needs Contents: write on the app repo.
 */
export async function publishVault(token, vault) {
  const url = `https://api.github.com/repos/${OWNER}/${APP_REPO}/contents/${VAULT_PATH}`
  const headers = { Authorization: `token ${token}`, Accept: 'application/vnd.github.object+json', 'Content-Type': 'application/json' }
  let res
  try {
    res = await fetch(url, { headers, cache: 'no-store' })
    const sha = res.ok ? (await res.json()).sha : null
    if (!res.ok && res.status !== 404) throw Object.assign(new Error(), { status: res.status })
    res = await fetch(url, {
      method: 'PUT', headers,
      body: JSON.stringify({ message: 'Update encrypted key vault', content: btoa(JSON.stringify(vault, null, 2) + '\n'), ...(sha ? { sha } : {}) }),
    })
  } catch (e) {
    if (e.status) res = { ok: false, status: e.status }
    else throw new Error(`GitHub: ${e?.message || 'network error'}`)
  }
  if (!res.ok) {
    const err = new Error(`VAULT_WRITE_${res.status}`)
    err.code = 'VAULT_WRITE'; err.status = res.status; err.repo = `${OWNER}/${APP_REPO}`
    throw err
  }
}
