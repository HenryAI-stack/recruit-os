// src/lib/crypto.js
// All encryption/decryption happens in the browser — data is NEVER stored unencrypted.
//
// The data key is derived from the user's passphrase at unlock time (see session.js).
// No secret is built into the app bundle: the bundle is public on GitHub Pages.

import { getDataKey } from './session.js'

const enc = new TextEncoder()

// v2: passphrase-derived key. Fixed salt so the same passphrase opens the data on every device.
export const DATA_SALT       = 'recruit-os-v2-data'
export const DATA_ITERATIONS = 600000
// v1 (legacy): key from the old VITE_ENCRYPTION_SECRET build variable — only used for migration
export const LEGACY_SALT       = 'recruit-os-v1'
export const LEGACY_ITERATIONS = 100000

export async function deriveKey(secret, salt, iterations) {
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: typeof salt === 'string' ? enc.encode(salt) : salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,                       // non-extractable
    ['encrypt', 'decrypt']
  )
}

export const deriveDataKey   = passphrase => deriveKey(passphrase, DATA_SALT, DATA_ITERATIONS)
export const deriveLegacyKey = secret     => deriveKey(secret, LEGACY_SALT, LEGACY_ITERATIONS)

// Safe base64 encoding — processes in 8 KB chunks to avoid
// "Maximum call stack size exceeded" when spreading large Uint8Arrays.
export function bytesToBase64(bytes) {
  const CHUNK = 8192
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

export async function encryptWith(key, data) {
  const iv         = crypto.getRandomValues(new Uint8Array(12))
  const encoded    = enc.encode(JSON.stringify(data))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded)
  const combined   = new Uint8Array(iv.byteLength + ciphertext.byteLength)
  combined.set(iv, 0)
  combined.set(new Uint8Array(ciphertext), iv.byteLength)
  return bytesToBase64(combined)          // ← chunk-safe, no stack overflow
}

export async function decryptWith(key, base64) {
  const combined  = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  const iv        = combined.slice(0, 12)
  const ciphertext= combined.slice(12)
  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext)
  return JSON.parse(new TextDecoder().decode(decrypted))
}

/** Encrypt raw bytes → iv (12 bytes) + AES-GCM ciphertext. For binary files (resumes). */
export async function encryptBytes(bytes, key = sessionKey()) {
  const iv         = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes))
  const combined   = new Uint8Array(12 + ciphertext.byteLength)
  combined.set(iv, 0)
  combined.set(ciphertext, 12)
  return combined
}

/** Reverse of encryptBytes. */
export async function decryptBytes(combined, key = sessionKey()) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: combined.subarray(0, 12) }, key, combined.subarray(12))
  return new Uint8Array(plain)
}

function sessionKey() {
  const key = getDataKey()
  if (!key) throw new Error('Locked: no data key (unlock with your passphrase first)')
  return key
}

/** Encrypt with the unlocked session key. */
export const encrypt = data   => encryptWith(sessionKey(), data)
/** Decrypt with the unlocked session key. */
export const decrypt = base64 => decryptWith(sessionKey(), base64)
