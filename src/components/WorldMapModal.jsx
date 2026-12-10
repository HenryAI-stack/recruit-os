// src/components/WorldMapModal.jsx
// World map opened from the sidebar World Clock — ported from people-os (without its
// direct-report pins): live day/night shading, sun position, clocks table and a time converter.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../lib/i18n.jsx'
import { getSubsolarPoint, terminatorLat } from '../lib/sunPosition.js'
import { LAND_POLYGONS } from '../lib/worldContinents.js'
import {
  CLOCKS, flagUrl, fmtTime, fmtDate, fmtTzAbbr, fmtTzFull, zonedToUtc, localDateStr, localTimeStr,
} from '../lib/worldClock.js'

export function GlobeIcon({ size = 14, color = 'currentColor' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink:0 }}>
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  )
}

// Plain equirectangular (2:1) projection — lon/lat map straight to x%/y%.
function toPercent(lat, lon) {
  return { left: ((lon + 180) / 360) * 100, top: ((90 - lat) / 180) * 100 }
}

// One <path> `d` per polygon covering all of its rings (outer boundary + holes) — paired with
// fill-rule="evenodd" so holes (e.g. the Caspian Sea) render as open water instead of land.
function polygonPath(rings) {
  return rings.map(ring => {
    const pts = ring.map(([lon, lat]) => {
      const { left, top } = toPercent(lat, lon)
      return `${left},${top}`
    })
    return `M ${pts.join(' L ')} Z`
  }).join(' ')
}

const GRATICULE_LONS = [-180, -150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150, 180]
const GRATICULE_LATS = [-60, -30, 0, 30, 60]

function nightPolygonPath(subsolar) {
  const northSide = subsolar.lat < 0 // night hugs the pole opposite the sun
  const points = []
  for (let lon = -180; lon <= 180; lon += 4) {
    const lat = terminatorLat(lon, subsolar)
    const { left, top } = toPercent(lat, lon)
    points.push(`${left},${top}`)
  }
  const edgeY = northSide ? 0 : 100
  points.push(`100,${edgeY}`, `0,${edgeY}`)
  return `M ${points.join(' L ')} Z`
}

// Drag the modal by its header. Mousedowns on buttons inside the header (the close ×) are
// ignored so they still click.
function useDraggable() {
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const start = useRef(null)

  const onMouseDown = useCallback(e => {
    if (e.button !== 0 || e.target.closest('button')) return
    start.current = { mx: e.clientX, my: e.clientY, px: pos.x, py: pos.y }
    function onMove(ev) {
      if (!start.current) return
      setPos({ x: start.current.px + ev.clientX - start.current.mx, y: start.current.py + ev.clientY - start.current.my })
    }
    function onUp() {
      start.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    e.preventDefault()
  }, [pos])

  return {
    handleProps: { onMouseDown, style: { cursor: 'grab', userSelect: 'none' } },
    style: { transform: `translate(${pos.x}px, ${pos.y}px)` },
  }
}

// A blocked flag CDN shouldn't leave broken-image icons — keep the space, hide the image.
const hideImg = e => { e.currentTarget.style.visibility = 'hidden' }

export default function WorldMapModal({ onClose }) {
  const { t, lang } = useT()
  const wc = t.worldClock
  const [now, setNow] = useState(() => new Date())
  const drag = useDraggable()

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 10000) // same cadence as the sidebar clock
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const subsolar  = useMemo(() => getSubsolarPoint(now), [now])
  const nightPath = useMemo(() => nightPolygonPath(subsolar), [subsolar])
  const sunPos    = useMemo(() => toPercent(subsolar.lat, subsolar.lon), [subsolar])
  const landPaths = useMemo(() => LAND_POLYGONS.map(polygonPath), [])

  // Portaled to <body> so it sits above the whole app, not inside the sidebar's layout.
  return createPortal(
    <div className="world-map-overlay" onMouseDown={e => e.target === e.currentTarget && onClose?.()}>
      <div className="world-map-modal" style={drag.style} role="dialog" aria-label={wc.mapTitle}>
        <div className="world-map-header" {...drag.handleProps} title={wc.dragHint}>
          <h2><GlobeIcon size={17} /> {wc.mapTitle}</h2>
          <button className="world-map-close" onClick={onClose} aria-label={wc.close} title={wc.close}>✕</button>
        </div>

        <div className="world-map-body">
          <div className="world-map-canvas-wrap">
            <div className="world-map-canvas">
              <svg className="world-map-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
                <defs>
                  <filter id="wm-terminator-soften" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="1.4" />
                  </filter>
                  <radialGradient id="wm-ocean-gradient" cx="50%" cy="45%" r="75%">
                    <stop offset="0%" stopColor="#122436" />
                    <stop offset="100%" stopColor="#060d16" />
                  </radialGradient>
                </defs>
                {/* Self-drawn base map — no external image, so it never depends on a network request. */}
                <rect x="0" y="0" width="100" height="100" fill="url(#wm-ocean-gradient)" />
                <g stroke="rgba(255,255,255,0.08)" strokeWidth="0.15">
                  {GRATICULE_LONS.map(lon => {
                    const x = ((lon + 180) / 360) * 100
                    return <line key={`lon${lon}`} x1={x} y1={0} x2={x} y2={100} />
                  })}
                  {GRATICULE_LATS.map(lat => {
                    const y = ((90 - lat) / 180) * 100
                    return <line key={`lat${lat}`} x1={0} y1={y} x2={100} y2={y} stroke={lat === 0 ? 'rgba(255,255,255,0.16)' : undefined} />
                  })}
                </g>
                <g fill="#3a5548" stroke="#557066" strokeWidth="0.1">
                  {landPaths.map((d, i) => <path key={i} fillRule="evenodd" d={d} />)}
                </g>
                <path d={nightPath} fill="rgba(6,10,25,0.55)" filter="url(#wm-terminator-soften)" />
                {/* Solar noon meridian — the longitude directly under the sun right now. */}
                <line x1={sunPos.left} y1={0} x2={sunPos.left} y2={100} stroke="rgba(255,210,92,0.55)" strokeWidth="0.3" strokeDasharray="1.2,1" />
              </svg>
            </div>
            <div className="world-map-pins">
              <div className="sun-marker" style={{ left: `${sunPos.left}%`, top: `${sunPos.top}%` }} title={wc.sunPosition} />
            </div>
          </div>

          <div className="world-map-clocks">
            <div className="world-map-clocks-title">{wc.title}</div>
            <table>
              <thead>
                <tr><th>{wc.city}</th><th>{wc.localTime}</th><th>{wc.timezone}</th></tr>
              </thead>
              <tbody>
                {CLOCKS.map(c => (
                  <tr key={c.id}>
                    <td>
                      <img src={flagUrl(c.country)} alt={c.country} onError={hideImg} className="world-map-clocks-flag" />
                      {wc.cities[c.id]}
                    </td>
                    <td className="world-map-clocks-time">
                      {fmtTime(now, c.tz)}
                      <div className="world-map-clocks-date">{fmtDate(now, c.tz, lang)}</div>
                    </td>
                    <td title={fmtTzFull(now, c.tz, lang)} className="world-map-clocks-tz">{fmtTzAbbr(now, c.tz)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <TimeConverter />
          </div>
        </div>

        <div className="world-map-legend">
          <span><span className="swatch swatch-night" /> {wc.night}</span>
          <span><span className="swatch swatch-sun" /> {wc.sun}</span>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── Time converter (under the clocks table) ───────────────────────────────────
// Enter a wall-clock date/time in one region; every other city shows the same instant in its own
// local time. Conversion goes through zonedToUtc (Intl, DST-correct on both ends).
const CONVERT_ORDER = ['bangalore', 'warsaw', 'mexico', 'chicago']

function dayDiff(fromDateStr, toDateStr) {
  const toUtc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
  return Math.round((toUtc(toDateStr) - toUtc(fromDateStr)) / 86400000)
}

function TimeConverter() {
  const { t, lang } = useT()
  const wc = t.worldClock
  const regions = CONVERT_ORDER.map(id => CLOCKS.find(c => c.id === id)).filter(Boolean)
  const [srcId, setSrcId] = useState('warsaw')
  const src = CLOCKS.find(c => c.id === srcId)
  const [date, setDate] = useState(() => localDateStr(src.tz, new Date()))
  const [time, setTime] = useState(() => localTimeStr(src.tz, new Date()))

  function setNow() {
    const n = new Date()
    setDate(localDateStr(src.tz, n))
    setTime(localTimeStr(src.tz, n))
  }

  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time)
  let instant = null
  if (valid) {
    const [y, m, d] = date.split('-').map(Number)
    const [hh, mm] = time.split(':').map(Number)
    instant = new Date(zonedToUtc(y, m, d, hh, mm, src.tz))
  }
  // A time skipped by a spring-forward DST change doesn't exist locally — say what it maps to.
  const shifted = instant && (localTimeStr(src.tz, instant) !== time || localDateStr(src.tz, instant) !== date)

  return (
    <div className="tz-convert">
      <div className="world-map-clocks-title">{wc.convert}</div>
      <select value={srcId} onChange={e => setSrcId(e.target.value)} aria-label={wc.regionLabel}>
        {regions.map(c => <option key={c.id} value={c.id}>{wc.regions[c.id]} ({wc.cities[c.id]})</option>)}
      </select>
      <div className="tz-convert-inputs">
        <input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label={wc.date} />
        <input type="time" value={time} onChange={e => setTime(e.target.value)} aria-label={wc.localTime} />
      </div>
      <div className="tz-convert-meta">
        <span title={instant ? fmtTzFull(instant, src.tz, lang) : ''}>{instant ? fmtTzAbbr(instant, src.tz) : ''}</span>
        <button type="button" className="tz-convert-now" onClick={setNow}>{wc.now}</button>
      </div>
      {shifted && (
        <div className="tz-convert-note">{wc.skipped.replace('{time}', localTimeStr(src.tz, instant))}</div>
      )}
      {instant ? (
        <table>
          <tbody>
            {CLOCKS.filter(c => c.id !== srcId).map(c => {
              const diff = dayDiff(date, localDateStr(c.tz, instant))
              return (
                <tr key={c.id}>
                  <td>
                    <img src={flagUrl(c.country)} alt={c.country} onError={hideImg} className="world-map-clocks-flag" />
                    {wc.cities[c.id]}
                  </td>
                  <td className="world-map-clocks-time">
                    {localTimeStr(c.tz, instant)}
                    <div className="world-map-clocks-date">
                      {fmtDate(instant, c.tz, lang)}
                      {diff !== 0 && (
                        <span className="tz-convert-day">
                          {diff > 0 ? `+${diff}` : `−${-diff}`} {Math.abs(diff) === 1 ? wc.day : wc.days}
                        </span>
                      )}
                    </div>
                  </td>
                  <td title={fmtTzFull(instant, c.tz, lang)} className="world-map-clocks-tz">{fmtTzAbbr(instant, c.tz)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <div className="tz-convert-note">{wc.enterTime}</div>
      )}
    </div>
  )
}
