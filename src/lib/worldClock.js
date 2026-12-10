// src/lib/worldClock.js
// Ported from people-os so both apps show the same World Clock. Shared by the sidebar widget
// (components/WorldClock.jsx) and the clocks table + time converter in WorldMapModal.jsx.
// City and region labels are translated in i18n.jsx (t.worldClock.cities / .regions, keyed by `id`).
// The first entry (Warsaw) is the reference city: the others show their offset from it, computed
// live by fmtOffsetFrom() — never hardcode it, it changes with DST (EU and US switch on different
// dates, India/Mexico City don't switch at all).
export const CLOCKS = [
  { id: 'warsaw',    country: 'PL', tz: 'Europe/Warsaw'       },
  { id: 'chicago',   country: 'US', tz: 'America/Chicago'     },
  { id: 'bangalore', country: 'IN', tz: 'Asia/Kolkata'        },
  { id: 'mexico',    country: 'MX', tz: 'America/Mexico_City' },
]

/** Small flag image (flagcdn.com) — emoji flags don't render on Windows. */
export function flagUrl(code) {
  return `https://flagcdn.com/16x12/${code.toLowerCase()}.png`
}

/** 'de' → 'de-DE', anything else → 'en-GB' (24h clock, day-month order in both). */
export function dateLocale(lang) {
  return lang === 'de' ? 'de-DE' : 'en-GB'
}

// ── Wall-clock ↔ instant conversion via Intl (no timezone library; DST-correct) ──
function tzOffsetMs(tz, date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(date).map((x) => [x.type, x.value])
  )
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - date.getTime()
}

/** Wall-clock time in `tz` → epoch ms. Second pass corrects for an offset change in between. */
export function zonedToUtc(y, m, d, hh, mm, tz) {
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  const first = guess - tzOffsetMs(tz, new Date(guess))
  return guess - tzOffsetMs(tz, new Date(first))
}

/** 'YYYY-MM-DD' calendar date of `date` in `tz`. */
export function localDateStr(tz, date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

/** 'HH:MM' wall-clock time of `date` in `tz` (24h). */
export function localTimeStr(tz, date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

/**
 * Current offset of `tz` relative to `baseTz` as a short label, e.g. '−6h', '+4.5h', '±0h'.
 * DST-correct for `now`, since both offsets come from Intl.
 */
export function fmtOffsetFrom(now, baseTz, tz) {
  const mins = Math.round((tzOffsetMs(tz, now) - tzOffsetMs(baseTz, now)) / 60000)
  if (mins === 0) return '±0h'
  const sign = mins > 0 ? '+' : '−'
  const h = Math.abs(mins) / 60
  return `${sign}${Number.isInteger(h) ? h : +h.toFixed(2)}h`
}

export function fmtTime(now, tz) {
  return now.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false })
}

export function fmtDate(now, tz, lang = 'en') {
  return now.toLocaleDateString(dateLocale(lang), { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' })
}

export function fmtTzAbbr(now, tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' })
    .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value || ''
}

export function fmtTzFull(now, tz, lang = 'en') {
  // Intl long name, with an override for a common browser inconsistency
  const overrides = { 'India Standard Time': 'Indian Standard Time' }
  const raw = new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-US', { timeZone: tz, timeZoneName: 'long' })
    .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value || ''
  return overrides[raw] || raw
}
