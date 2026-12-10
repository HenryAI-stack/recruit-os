// src/lib/session.js
// Holds the unlocked secrets in memory only: GitHub token, OpenRouter key, data key.
//
// Nothing secret is built into the (public) app bundle. The keys come from the central,
// passphrase-encrypted vault (vault.js). The localStorage vault below is only read to
// move keys from devices set up with the previous version into the central vault.

const VAULT_KEY = 'recruit-os-vault'

let session = null   // { token, openrouterKey, dataKey }

export const getSession       = () => session
export const getDataKey       = () => session?.dataKey || null
export const getGithubToken   = () => session?.token || ''
export const getOpenRouterKey = () => session?.openrouterKey || ''
export const setSession       = s  => { session = s }
export const lock             = () => { session = null }

export function readVault() {
  try {
    const v = JSON.parse(localStorage.getItem(VAULT_KEY) || 'null')
    return v?.v === 2 && typeof v.blob === 'string' ? v : null
  } catch { return null }
}
export function clearVault()     { localStorage.removeItem(VAULT_KEY) }
