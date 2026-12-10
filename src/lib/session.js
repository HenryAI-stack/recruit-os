// src/lib/session.js
// Holds the unlocked secrets in memory only: GitHub token, OpenRouter key, data key.
//
// Nothing secret is built into the (public) app bundle. On each device the user enters
// the GitHub token and OpenRouter key once; they are kept in localStorage, encrypted
// with the passphrase-derived key ("vault"). After a reload the passphrase unlocks them.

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
export function writeVault(blob) { localStorage.setItem(VAULT_KEY, JSON.stringify({ v: 2, blob })) }
export function clearVault()     { localStorage.removeItem(VAULT_KEY) }
