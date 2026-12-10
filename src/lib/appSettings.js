// src/lib/appSettings.js
// App settings that must reach every device: the Microsoft Graph token and the SharePoint
// export target. Stored as data/settings.enc in the private data repo, AES-GCM encrypted with
// the passphrase-derived data key like every collection.
//
// Why not vault.json: the Graph Explorer token is replaced about every hour. vault.json lives in
// the public app repo, so each change would be a commit there plus a Pages redeploy (~2 min until
// other devices see it). The data repo write is immediate and needs no deploy. The vault keeps the
// keys needed *before* the data can be read (GitHub token, OpenRouter key).
//
// Shape: { msGraphToken, msGraphTokenSavedAt, sharepoint: { siteUrl, library, folder } }

import { encrypt, decrypt } from './crypto.js'
import { ghGet, ghPut } from './github-api.js'
import { getDataKey } from './session.js'

const FILE = 'settings.enc'

let cache = null        // { key, value } — tied to the data key, so a lock/unlock reloads it
let pending = null

/** Settings already loaded for this unlocked session, or null. */
export function getAppSettingsSync() {
  return cache && cache.key === getDataKey() ? cache.value : null
}

/** Loads settings.enc once per unlocked session. A missing file = {}; other errors throw. */
export async function loadAppSettings({ force = false } = {}) {
  const key = getDataKey()
  if (!key) throw new Error('locked')
  if (!force && cache?.key === key) return cache.value
  if (!force && pending) return pending
  pending = (async () => {
    const { content } = await ghGet(FILE)
    const value = content ? await decrypt(content) : {}
    cache = { key, value: value && typeof value === 'object' ? value : {} }
    return cache.value
  })()
  try { return await pending } finally { pending = null }
}

/** Merges `patch` into the stored settings and writes the encrypted file. Returns the new settings. */
export async function saveAppSettings(patch) {
  const current = await loadAppSettings({ force: true })   // fresh read: another device may have written
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() }
  const { sha } = await ghGet(FILE)
  await ghPut(FILE, await encrypt(next), sha, `update ${FILE}`)
  cache = { key: getDataKey(), value: next }
  window.dispatchEvent(new CustomEvent(SETTINGS_CHANGED, { detail: next }))
  return next
}

export const SETTINGS_CHANGED = 'recruit-os-settings-changed'
