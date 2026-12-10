// src/lib/msgraph.js
// Microsoft Graph: the pasted Graph Explorer access token and the SharePoint upload used by
// the per-job "Export to SharePoint" (sharepointExport.js).
//
// Token: https://developer.microsoft.com/graph/graph-explorer → sign in → profile picture →
// "Access token". It expires after about an hour, so it's pasted again in Settings when needed.
// It's stored encrypted in the data repo (appSettings.js), never in the bundle.

import { getAppSettingsSync } from './appSettings.js'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const GRAPH_RESOURCE_ID = '00000003-0000-0000-c000-000000000000'

// Writing files into a SharePoint document library needs one of these (delegated) permissions.
export const SHAREPOINT_WRITE_SCOPES = ['Sites.ReadWrite.All', 'Files.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All']
// Writing into the signed-in user's own OneDrive for Business (/me/drive).
export const ONEDRIVE_WRITE_SCOPES = ['Files.ReadWrite', 'Files.ReadWrite.All', 'Sites.ReadWrite.All']

// Export target when none is set: Max's OneDrive folder "Documents\Recruitment"
// (locally "OneDrive - <company>\Documents\Recruitment" = /me/drive/root:/Documents/Recruitment).
export const DEFAULT_TARGET = { kind: 'onedrive', siteUrl: '', library: '', folder: 'Documents/Recruitment' }

/** The configured export target, with defaults. kind: 'onedrive' | 'sharepoint'. */
export function exportTarget(settings) {
  const t = { ...DEFAULT_TARGET, ...(settings?.sharepoint || {}) }
  if (!settings?.sharepoint?.kind) t.kind = t.siteUrl ? 'sharepoint' : 'onedrive'
  return t
}

export const scopesFor = target => target?.kind === 'sharepoint' ? SHAREPOINT_WRITE_SCOPES : ONEDRIVE_WRITE_SCOPES

/** A pasted token can carry "Bearer ", quotes or line breaks — Graph rejects all of those. */
export function normalizeToken(token) {
  return String(token || '').replace(/\s+/g, '').replace(/^bearer/i, '').replace(/^["']+|["']+$/g, '')
}

export function getGraphToken() {
  return normalizeToken(getAppSettingsSync()?.msGraphToken)
}

/**
 * Reads the token's JWT payload (no signature check — display-only hints; Graph stays the
 * authority). Returns null if it doesn't parse.
 * kind: 'delegated' (normal Graph Explorer token) | 'app' | 'id' (ID token, copied from the wrong
 * place) | 'other-aud' (token for another API) | 'none' (Graph token without permissions).
 */
export function getTokenInfo(token = getGraphToken()) {
  try {
    const part = normalizeToken(token).split('.')[1]
    if (!part) return null
    let b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    while (b64.length % 4) b64 += '='
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))))
    const scp   = String(p.scp || '').split(' ').filter(Boolean)
    const roles = Array.isArray(p.roles) ? p.roles : []
    const aud   = String(p.aud || '')
    const isGraph = aud === GRAPH_RESOURCE_ID || /^https:\/\/graph\.microsoft\.(com|us)\/?$/i.test(aud)
    return {
      scopes:    [...new Set([...scp, ...roles])],
      expiresAt: p.exp ? new Date(p.exp * 1000) : null,
      account:   p.upn || p.preferred_username || p.unique_name || p.email || '',
      aud, isGraph,
      kind: !isGraph ? (!scp.length && !roles.length ? 'id' : 'other-aud')
          : scp.length ? 'delegated' : roles.length ? 'app' : 'none',
    }
  } catch { return null }
}

export function tokenHasAnyScope(info, scopes) {
  return !!info && info.isGraph && info.scopes.some(s => scopes.includes(s))
}

/** Minutes until the token expires (negative = expired), or null if unknown. */
export function tokenMinutesLeft(info, now = Date.now()) {
  return info?.expiresAt ? Math.round((info.expiresAt.getTime() - now) / 60000) : null
}

// ── Errors ────────────────────────────────────────────────────────────────────

function graphError(status, what, detail = '') {
  let msg
  if (status === 401) msg = 'Microsoft-Token abgelaufen – neuen in den Einstellungen einfügen / Microsoft token expired – paste a fresh one in Settings.'
  else if (status === 403) {
    const info = getTokenInfo()
    msg = info && !tokenHasAnyScope(info, ONEDRIVE_WRITE_SCOPES) && !tokenHasAnyScope(info, SHAREPOINT_WRITE_SCOPES)
      ? 'Dem Token fehlt die Schreibberechtigung (Files.ReadWrite bzw. Sites.ReadWrite.All) – im Graph Explorer zustimmen und neuen Token kopieren / The token lacks write permission (Files.ReadWrite or Sites.ReadWrite.All) – consent in Graph Explorer and copy a fresh token.'
      : 'Kein Schreibrecht auf diesem Ziel / no write access to this target (403).'
  }
  else if (status === 404) msg = `Nicht gefunden / not found: ${what}`
  else if (status === 423) msg = 'Datei ist gesperrt (in Word geöffnet?) / file is locked (open in Word?).'
  else if (status === 507) msg = 'SharePoint-Speicher voll / SharePoint storage full.'
  else msg = `Microsoft Graph ${status}: ${what}`
  const err = new Error(detail ? `${msg} (${detail})` : msg)
  err.status = status
  return err
}

async function gFetch(url, opts = {}, what = url) {
  const token = getGraphToken()
  if (!token) throw new Error('Kein Microsoft-Graph-Token – in den Einstellungen einfügen / No Microsoft Graph token – add one in Settings.')
  let res
  try {
    res = await fetch(url.startsWith('http') ? url : `${GRAPH}${url}`, {
      ...opts, cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
    })
  } catch (e) { throw new Error(`Microsoft Graph: ${e?.message || 'network error'} (${what})`) }
  if (!res.ok) {
    let detail = ''
    try { detail = (await res.json())?.error?.message || '' } catch {}
    throw graphError(res.status, what, detail)
  }
  return res
}

// ── SharePoint target ─────────────────────────────────────────────────────────

/** "https://x.sharepoint.com/sites/Recruiting/Shared Documents/Forms/AllItems.aspx" → site URL part. */
export function siteUrlOf(raw) {
  const u = new URL(String(raw || '').trim())
  const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean)
  // /sites/<name> or /teams/<name>; anything else = root site
  const i = parts.findIndex(p => /^(sites|teams)$/i.test(p))
  const path = i >= 0 && parts[i + 1] ? `/${parts[i]}/${parts[i + 1]}` : ''
  return { host: u.hostname, path }
}

/**
 * Resolves the configured target → { siteId, siteName, siteWebUrl, driveId, driveName, driveWebUrl }.
 * `library` is the document library's name as shown in SharePoint (e.g. "Dokumente", "Recruiting")
 * or its URL name ("Shared Documents"); empty = the site's default library.
 */
export async function resolveTarget({ kind = 'sharepoint', siteUrl, library = '' }) {
  if (kind === 'onedrive') {
    const d = await (await gFetch('/me/drive?$select=id,name,webUrl,driveType', {}, 'OneDrive')).json()
    return { siteId: null, siteName: 'OneDrive', siteWebUrl: d.webUrl, driveId: d.id, driveName: d.name || 'OneDrive', driveWebUrl: d.webUrl }
  }
  if (!siteUrl) throw new Error('Keine SharePoint-Site eingestellt / no SharePoint site configured (Settings).')
  let site
  try { site = siteUrlOf(siteUrl) } catch { throw new Error(`Ungültige SharePoint-Adresse / invalid SharePoint address: ${siteUrl}`) }
  const siteRes = await gFetch(`/sites/${site.path ? `${site.host}:${encodeURI(site.path)}` : site.host}?$select=id,displayName,webUrl`, {}, `SharePoint site ${site.host}${site.path}`)
  const s = await siteRes.json()

  let drive
  const lib = library.trim().toLowerCase()
  if (!lib) {
    drive = await (await gFetch(`/sites/${s.id}/drive?$select=id,name,webUrl`, {}, 'document library')).json()
  } else {
    const drives = (await (await gFetch(`/sites/${s.id}/drives?$select=id,name,webUrl`, {}, 'document libraries')).json()).value || []
    const urlName = d => decodeURIComponent((d.webUrl || '').split('/').pop() || '').toLowerCase()
    drive = drives.find(d => d.name?.toLowerCase() === lib) || drives.find(d => urlName(d) === lib)
    if (!drive) throw new Error(`Bibliothek "${library}" nicht gefunden / library not found. Vorhanden / available: ${drives.map(d => d.name).join(', ') || '–'}`)
  }
  return { siteId: s.id, siteName: s.displayName, siteWebUrl: s.webUrl, driveId: drive.id, driveName: drive.name, driveWebUrl: drive.webUrl }
}

// SharePoint rejects " * : < > ? / \ | in names, and names ending in a dot or space.
export function safeName(name, fallback = 'Export') {
  const s = String(name || '').replace(/["*:<>?/\\|#%\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '')
  return (s || fallback).slice(0, 120)
}

const encPath = segments => segments.filter(Boolean).map(encodeURIComponent).join('/')
export const splitFolder = folder => String(folder || '').split('/').map(s => s.trim()).filter(Boolean)

const SIMPLE_LIMIT = 4 * 1024 * 1024
const CHUNK        = 320 * 1024 * 12        // 3.75 MiB — upload-session chunks must be multiples of 320 KiB

/**
 * Uploads (or replaces) one file at `segments` (folder names + file name) inside the drive.
 * Missing folders are created. Replacing keeps the previous file in the version history.
 * Returns the driveItem { id, name, webUrl, parentReference }.
 */
export async function uploadFile(driveId, segments, data, contentType = 'application/octet-stream') {
  const path = encPath(segments)
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data
  if (bytes.byteLength <= SIMPLE_LIMIT) {
    const res = await gFetch(`/drives/${driveId}/root:/${path}:/content`, {
      method: 'PUT', headers: { 'Content-Type': contentType }, body: bytes,
    }, `upload ${segments.at(-1)}`)
    return res.json()
  }
  // Larger files: upload session (the upload URL is pre-authorised — no Authorization header).
  const session = await (await gFetch(`/drives/${driveId}/root:/${path}:/createUploadSession`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }),
  }, `upload ${segments.at(-1)}`)).json()
  let item = null
  for (let start = 0; start < bytes.byteLength; start += CHUNK) {
    const end = Math.min(start + CHUNK, bytes.byteLength)
    const res = await fetch(session.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes ${start}-${end - 1}/${bytes.byteLength}` },
      body: bytes.subarray(start, end),
    })
    if (!res.ok) throw graphError(res.status, `upload ${segments.at(-1)}`)
    if (res.status === 200 || res.status === 201) item = await res.json()
  }
  return item
}

/** The folder's driveItem (for its webUrl), or null if it doesn't exist. */
export async function getFolder(driveId, segments) {
  try { return await (await gFetch(`/drives/${driveId}/root:/${encPath(segments)}?$select=id,name,webUrl`, {}, segments.join('/'))).json() }
  catch (e) { if (e.status === 404) return null; throw e }
}

/** Signed-in Microsoft account (health check). */
export async function graphMe() {
  return (await gFetch('/me?$select=userPrincipalName,displayName', {}, '/me')).json()
}
