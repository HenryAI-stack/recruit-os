// src/lib/healthChecks.js
// Live checks for every external service RecruitOS depends on (Settings → "Connections"),
// modelled on PeopleOS. Each check makes cheap, read-only requests and returns
//   { status: 'ok' | 'warn' | 'error' | 'off', detail: string }
// ('off' = deliberately not set up, e.g. no Graph token yet). Checks never throw, never write
// data and never call the AI model (the proxy's GET is a free health ping).
// `c` is the translated message set (t.settings.checks in i18n.jsx).

import { getIdToken, getCurrentUser, refreshIdToken } from './auth.js'
import { getGithubToken, getOpenRouterKey } from './session.js'
import { fetchVault, OWNER, APP_REPO } from './vault.js'
import { AI_PROXY_URL } from './ai.js'
import { getAppSettingsSync } from './appSettings.js'
import { peopleOsConfig, testPeopleOs } from './peopleOs.js'
import { getGraphToken, getTokenInfo, tokenMinutesLeft, tokenHasAnyScope, resolveTarget, graphMe, exportTarget, scopesFor } from './msgraph.js'

const DATA_REPO = import.meta.env.VITE_GITHUB_REPO
const TIMEOUT_MS = 15000
const EXPIRY_WARN_DAYS = 14

const hostOf = url => { try { return new URL(url).host } catch { return url } }

/** fetch with a timeout → { res } | { netError: 'timeout' | 'blocked' } */
async function probe(url, init = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try { return { res: await fetch(url, { ...init, signal: ctl.signal, cache: 'no-store' }) } }
  catch (e) { return { netError: e?.name === 'AbortError' ? 'timeout' : 'blocked' } }
  finally { clearTimeout(timer) }
}

const unreachable = (c, netError, host) => ({ status: 'error', detail: netError === 'timeout' ? c.timeout(host, TIMEOUT_MS / 1000) : c.blocked(host) })

// Fine-grained PATs report their expiry in a header (when GitHub exposes it to the browser).
function githubExpiry(c, res) {
  const raw = res.headers.get('github-authentication-token-expiration')
  if (!raw) return { warn: false, text: '' }
  const d = new Date(raw.replace(' UTC', 'Z').replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return { warn: false, text: '' }
  const days = Math.floor((d.getTime() - Date.now()) / 86400000)
  return { warn: days < EXPIRY_WARN_DAYS, text: c.patExpiry(d, days < EXPIRY_WARN_DAYS) }
}

async function githubRepo(c, repo) {
  const token = getGithubToken()
  if (!token) return { error: { status: 'error', detail: c.locked } }
  const { res, netError } = await probe(`https://api.github.com/repos/${OWNER}/${repo}`, {
    headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github+json' },
  })
  if (netError) return { error: unreachable(c, netError, 'api.github.com') }
  if (res.status === 401) return { error: { status: 'error', detail: c.ghRejected } }
  if (res.status === 403 || res.status === 404) return { error: { status: 'error', detail: c.ghNoAccess(`${OWNER}/${repo}`, res.status) } }
  if (!res.ok) return { error: { status: 'error', detail: c.answered('GitHub', res.status) } }
  return { repo: await res.json().catch(() => ({})), res }
}

// ── The checks ────────────────────────────────────────────────────────────────

async function checkFirebase(c) {
  const user = getCurrentUser()
  if (!user) return { status: 'error', detail: c.notSignedIn }
  try {
    await refreshIdToken()                // forces a round-trip to Google
    return { status: 'ok', detail: c.signedInAs(user.email) }
  } catch (e) {
    return e?.code === 'auth/network-request-failed'
      ? { status: 'error', detail: c.blocked('Google / Firebase') }
      : { status: 'error', detail: c.firebaseProblem(e?.code || e?.message || '?') }
  }
}

async function checkDataRepo(c) {
  if (!OWNER || !DATA_REPO) return { status: 'error', detail: c.dataRepoUnset }
  const { repo, res, error } = await githubRepo(c, DATA_REPO)
  if (error) return error
  const exp = githubExpiry(c, res)
  if (repo.private === false) return { status: 'warn', detail: c.dataRepoPublic(`${OWNER}/${DATA_REPO}`) + exp.text }
  if (repo.permissions && !repo.permissions.push) return { status: 'error', detail: c.readOnly(`${OWNER}/${DATA_REPO}`) }
  return { status: exp.warn ? 'warn' : 'ok', detail: c.dataRepoOk(`${OWNER}/${DATA_REPO}`) + exp.text }
}

async function checkVault(c) {
  let vault
  try { vault = await fetchVault() } catch (e) { return { status: 'error', detail: e.message } }
  if (!vault) return { status: 'error', detail: c.vaultMissing }
  const { repo, error } = await githubRepo(c, APP_REPO)
  if (error) return { status: 'warn', detail: c.vaultOk(vault.updatedAt) + ' ' + error.detail }
  if (repo.permissions && !repo.permissions.push) return { status: 'warn', detail: c.vaultOk(vault.updatedAt) + ' ' + c.vaultNoWrite(`${OWNER}/${APP_REPO}`) }
  return { status: 'ok', detail: c.vaultOk(vault.updatedAt) + ' ' + c.vaultWritable(`${OWNER}/${APP_REPO}`) }
}

async function checkAi(c) {
  if (!AI_PROXY_URL) {
    return getOpenRouterKey()
      ? { status: 'warn', detail: c.aiDirect }
      : { status: 'off', detail: c.aiOff }
  }
  const host = hostOf(AI_PROXY_URL)
  let idToken
  try { idToken = await getIdToken() } catch { idToken = null }
  if (!idToken) return { status: 'error', detail: c.notSignedIn }
  const { res, netError } = await probe(AI_PROXY_URL, { headers: { Authorization: `Bearer ${idToken}` } })
  if (netError) return unreachable(c, netError, host)
  let body = null
  try { body = await res.json() } catch {}
  if (res.status === 405) return { status: 'warn', detail: c.aiOldProxy(host) }
  if (!res.ok) return { status: 'error', detail: body?.error?.message || c.answered(host, res.status) }
  const or = body?.openrouter || {}
  if (!body?.ok) return { status: 'error', detail: or.message || c.aiKeyRejected }
  const bits = [`${host} → OpenRouter OK`]
  if (typeof or.usageMonthly === 'number')   bits.push(c.aiUsage(or.usageMonthly.toFixed(2)))
  if (typeof or.limitRemaining === 'number') bits.push(c.aiLeft(or.limitRemaining.toFixed(2)))
  if (body.model) bits.push(body.model)
  const low = typeof or.limitRemaining === 'number' && or.limitRemaining < 1
  return { status: low ? 'warn' : 'ok', detail: bits.join(' · ') + (low ? ` — ${c.aiTopUp}` : '') }
}

async function checkGraph(c) {
  const token = getGraphToken()
  if (!token) return { status: 'off', detail: c.graphNoToken }
  const info = getTokenInfo(token)
  const mins = tokenMinutesLeft(info)
  if (mins !== null && mins <= 0) return { status: 'error', detail: c.graphExpired(info.expiresAt) }
  let me
  try { me = await graphMe() } catch (e) { return { status: 'error', detail: e.message } }
  const who = me.userPrincipalName || me.displayName || ''
  const noWrite = info && !tokenHasAnyScope(info, scopesFor(exportTarget(getAppSettingsSync())))
  if (noWrite) return { status: 'warn', detail: c.graphOk(who, mins) + ' ' + c.graphNoWrite }
  return { status: mins !== null && mins < 10 ? 'warn' : 'ok', detail: c.graphOk(who, mins) }
}

async function checkSharePoint(c) {
  const sp = exportTarget(getAppSettingsSync())
  if (sp.kind === 'sharepoint' && !sp.siteUrl) return { status: 'off', detail: c.spNoTarget }
  if (!getGraphToken()) return { status: 'off', detail: c.spNeedsToken }
  try {
    const t = await resolveTarget(sp)
    const folder = sp.folder ? ` / ${sp.folder}` : ''
    return { status: 'ok', detail: `${t.siteName} → ${t.driveName}${folder}` }
  } catch (e) { return { status: 'error', detail: e.message } }
}

async function checkPeopleOs(c) {
  const cfg = peopleOsConfig(getAppSettingsSync())
  if (!cfg.secret) return { status: 'off', detail: c.poOff }
  try {
    const r = await testPeopleOs(cfg)
    if (r.canWrite === false) return { status: 'error', detail: c.readOnly(r.repoName) }
    if (!r.isPrivate) return { status: 'warn', detail: c.dataRepoPublic(r.repoName) }
    return { status: 'ok', detail: c.poOk(r.repoName, r.count) }
  } catch (e) {
    return { status: 'error', detail: e.message === 'WRONG_SECRET' ? c.poWrongSecret : e.message }
  }
}

/** In display order. `run(c)` never throws (see runConnectionCheck). */
export const CONNECTIONS = [
  { id: 'firebase',   run: checkFirebase },
  { id: 'data',       run: checkDataRepo },
  { id: 'vault',      run: checkVault },
  { id: 'ai',         run: checkAi },
  { id: 'graph',      run: checkGraph },
  { id: 'sharepoint', run: checkSharePoint },
  { id: 'peopleos',   run: checkPeopleOs },
]

export async function runConnectionCheck(conn, c) {
  const t0 = performance.now()
  let result
  try { result = await conn.run(c) } catch (e) { result = { status: 'error', detail: e?.message || String(e) } }
  return { ...result, ms: Math.round(performance.now() - t0), checkedAt: Date.now() }
}
