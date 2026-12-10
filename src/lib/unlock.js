// src/lib/unlock.js
// Passphrase unlock, first-time setup and one-time migration from the old build-time secret.
//
// Keys (GitHub token, OpenRouter key) live centrally in the passphrase-encrypted
// public/vault.json (see vault.js), so any device needs only Google login + passphrase.

import { deriveDataKey, deriveLegacyKey, encryptWith, decryptWith } from './crypto.js'
import { checkAccess, ghGet, ghPut, ghList } from './github-api.js'
import { COLLECTIONS, checkMeta, writeMeta } from './github-storage.js'
import { setSession, lock, readVault, clearVault } from './session.js'
import { openVault, sealVault, publishVault } from './vault.js'

export const MIN_PASSPHRASE = 16

function fail(code) { const e = new Error(code); e.code = code; return e }

/** Unlock the session and check the passphrase against data/meta.enc → 'ok' | 'setup'. */
async function finish(dataKey, creds) {
  setSession({ token: creds.token, openrouterKey: creds.openrouterKey || '', dataKey })
  let state
  try { state = await checkMeta(dataKey) }
  catch (e) { lock(); throw e }
  if (state === 'wrong') { lock(); throw fail('WRONG_PASSPHRASE') }
  return state === 'ok' ? 'ok' : 'setup'
}

async function publish(passphrase, creds) {
  await publishVault(creds.token, await sealVault(passphrase, creds))
  clearVault()                                   // drop any old per-device copy
}

/** Normal unlock: passphrase opens the central vault. */
export async function unlockWithVault(vault, passphrase) {
  let creds
  try { creds = await openVault(vault, passphrase) }
  catch { throw fail('WRONG_PASSPHRASE') }
  return finish(await deriveDataKey(passphrase), creds)
}

/** Devices set up with the previous version: keys stored only in this browser → move them to the central vault. */
export async function unlockFromLocalVault(passphrase) {
  const local = readVault()
  if (!local) throw fail('NO_VAULT')
  const dataKey = await deriveDataKey(passphrase)
  let creds
  try { creds = await decryptWith(dataKey, local.blob) }
  catch { throw fail('WRONG_PASSPHRASE') }
  const state = await finish(dataKey, creds)
  if (state === 'ok') await publish(passphrase, creds)
  return state
}

/**
 * First setup, or replacing the keys. With an existing vault the passphrase must open it,
 * so the keys can only be replaced by someone who knows it.
 */
export async function unlockWithCredentials(passphrase, token, openrouterKey, existingVault = null) {
  if (existingVault) {
    try { await openVault(existingVault, passphrase) } catch { throw fail('WRONG_PASSPHRASE') }
  }
  const creds = { token: token.trim(), openrouterKey: openrouterKey.trim() }
  await checkAccess(creds.token)
  const state = await finish(await deriveDataKey(passphrase), creds)
  if (state === 'ok') await publish(passphrase, creds)
  return state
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

/** Finish setup: write the passphrase check file and publish the central key vault. */
export async function completeSetup(session, passphrase) {
  await writeMeta(session.dataKey)
  await publish(passphrase, session)
}
