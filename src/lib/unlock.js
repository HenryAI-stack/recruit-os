// src/lib/unlock.js
// Passphrase unlock, first-time setup and one-time migration from the old build-time secret.

import { deriveDataKey, deriveLegacyKey, encryptWith, decryptWith } from './crypto.js'
import { checkAccess, ghGet, ghPut, ghList } from './github-api.js'
import { COLLECTIONS, checkMeta, writeMeta } from './github-storage.js'
import { setSession, lock, readVault, writeVault } from './session.js'

export const MIN_PASSPHRASE = 12

function fail(code) { const e = new Error(code); e.code = code; return e }

/**
 * Result: 'ok' (unlocked, data readable) or 'setup' (credentials valid, but the data repo
 * has no passphrase check file yet → first-time setup or migration needed).
 * Throws an Error with code WRONG_PASSPHRASE, or a GitHub error.
 */
async function finish(passphraseKey, creds, { saveVault }) {
  setSession({ ...creds, dataKey: passphraseKey })
  let state
  try { state = await checkMeta(passphraseKey) }
  catch (e) { lock(); throw e }
  if (state === 'wrong') { lock(); throw fail('WRONG_PASSPHRASE') }
  if (state === 'ok' && saveVault) writeVault(await encryptWith(passphraseKey, creds))
  return state === 'ok' ? 'ok' : 'setup'
}

/** Unlock with the credentials stored (encrypted) on this device. */
export async function unlockFromVault(passphrase) {
  const vault = readVault()
  if (!vault) throw fail('NO_VAULT')
  const key = await deriveDataKey(passphrase)
  let creds
  try { creds = await decryptWith(key, vault.blob) }
  catch { throw fail('WRONG_PASSPHRASE') }
  return finish(key, creds, { saveVault: false })
}

/** Unlock on a new device (or after "change access data"): passphrase + token + AI key. */
export async function unlockWithCredentials(passphrase, token, openrouterKey) {
  token = token.trim(); openrouterKey = openrouterKey.trim()
  await checkAccess(token)
  const key = await deriveDataKey(passphrase)
  return finish(key, { token, openrouterKey }, { saveVault: true })
}

/** Whether the data repo still holds data from before the passphrase (v1). */
export async function hasLegacyData() {
  for (const n of COLLECTIONS) if ((await ghGet(`${n}.enc`)).content) return true
  return (await ghList('resumes')).some(f => f.endsWith('.enc'))
}

/**
 * Re-encrypt every collection and resume from the old secret to the passphrase key.
 * Safe to re-run: files that already open with the new key are skipped.
 */
export async function migrateLegacy(legacySecret, dataKey, onProgress = () => {}) {
  const legacyKey = await deriveLegacyKey(legacySecret)
  const resumes   = (await ghList('resumes')).filter(f => f.endsWith('.enc')).map(f => `resumes/${f}`)
  const files     = [...COLLECTIONS.map(n => `${n}.enc`), ...resumes]
  for (let i = 0; i < files.length; i++) {
    onProgress(i, files.length, files[i])
    const { content, sha } = await ghGet(files[i])
    if (!content) continue
    try { await decryptWith(dataKey, content); continue } catch {}         // already migrated
    let data
    try { data = await decryptWith(legacyKey, content) }
    catch { throw fail('WRONG_LEGACY_SECRET') }
    await ghPut(files[i], await encryptWith(dataKey, data), sha, `re-encrypt ${files[i]}`)
  }
  onProgress(files.length, files.length, '')
}

/** Finish setup: write the passphrase check file and remember the credentials on this device. */
export async function completeSetup(session) {
  await writeMeta(session.dataKey)
  writeVault(await encryptWith(session.dataKey, { token: session.token, openrouterKey: session.openrouterKey }))
}
