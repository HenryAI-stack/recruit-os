// src/lib/auth.js
import { initializeApp }          from 'firebase/app'
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth'

const firebaseConfig = {
  apiKey:     import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:  import.meta.env.VITE_FIREBASE_PROJECT_ID,
}

const app      = initializeApp(firebaseConfig)
const auth     = getAuth(app)
const provider = new GoogleAuthProvider()

// Only this email is allowed to access the system
const ALLOWED_EMAIL = import.meta.env.VITE_ALLOWED_EMAIL

export async function loginWithGoogle() {
  const result = await signInWithPopup(auth, provider)
  // Immediately sign out if the email is not on the whitelist
  if (result.user.email !== ALLOWED_EMAIL) {
    await signOut(auth)
    throw new Error('ACCESS_DENIED')
  }
  return result.user
}

export async function logout() {
  await signOut(auth)
}

export function onAuth(callback) {
  return onAuthStateChanged(auth, callback)
}

/** Firebase ID token of the signed-in user (refreshed automatically), for the AI proxy. */
export async function getIdToken() {
  return auth.currentUser ? auth.currentUser.getIdToken() : null
}

export function getCurrentUser() { return auth.currentUser }

/** Forces a fresh ID token from Google (health check: proves the connection). */
export async function refreshIdToken() {
  if (!auth.currentUser) throw new Error('not signed in')
  return auth.currentUser.getIdToken(true)
}
