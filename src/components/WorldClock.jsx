// src/components/WorldClock.jsx
// Sidebar World Clock, same behaviour as in people-os: one line per city with its offset from
// Warsaw (the reference clock) and a "+1d"/"−1d" marker when a city is on another calendar day.
// Full date and time-zone name are in each row's tooltip and in the world map's table.
// Clicking the title opens the world map (day/night, clocks table, time converter).
// Collapsed sidebar: just a globe button (tooltip lists all times) that opens the same map.
import { useEffect, useState } from 'react'
import { useT } from '../lib/i18n.jsx'
import { CLOCKS, flagUrl, fmtTime, fmtDate, fmtTzAbbr, fmtTzFull, fmtOffsetFrom, localDateStr } from '../lib/worldClock.js'
import WorldMapModal, { GlobeIcon } from './WorldMapModal.jsx'

function MapIcon({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink:0 }}>
      <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
      <line x1="8" y1="2" x2="8" y2="18" />
      <line x1="16" y1="6" x2="16" y2="22" />
    </svg>
  )
}

// A blocked flag CDN shouldn't leave broken-image icons — keep the space, hide the image.
const hideImg = e => { e.currentTarget.style.visibility = 'hidden' }

export default function WorldClock({ collapsed }) {
  const { t, lang } = useT()
  const wc = t.worldClock
  const [now, setNow] = useState(() => new Date())
  const [mapOpen, setMapOpen] = useState(false)

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 10000)
    return () => clearInterval(id)
  }, [])

  const base = CLOCKS[0]
  const baseDate = localDateStr(base.tz, now)
  const map = mapOpen && <WorldMapModal onClose={() => setMapOpen(false)} />

  if (collapsed) {
    const summary = CLOCKS.map(c => `${wc.cities[c.id]}  ${fmtTime(now, c.tz)}`).join('\n')
    return (
      <div style={{ padding:'0 10px 8px', display:'flex', justifyContent:'center' }}>
        <button className="world-clock-mini" onClick={() => setMapOpen(true)}
          title={`${wc.title}\n${summary}`} aria-label={wc.openMap}>
          <GlobeIcon size={15} />
          <span className="world-clock-mini-time">{fmtTime(now, base.tz)}</span>
        </button>
        {map}
      </div>
    )
  }

  return (
    <div className="world-clock">
      <button className="world-clock-title-btn" onClick={() => setMapOpen(true)} title={wc.openMap}>
        <GlobeIcon size={12} /> {wc.title}
        <span className="world-clock-map-icon"><MapIcon /></span>
      </button>
      {map}
      {CLOCKS.map(c => {
        const d = localDateStr(c.tz, now)
        const dayDiff = d === baseDate ? '' : (d > baseDate ? '+1d' : '−1d')
        const city = wc.cities[c.id]
        return (
          <div key={c.id} className="wc-row"
            title={`${city} · ${fmtDate(now, c.tz, lang)} · ${fmtTzAbbr(now, c.tz)} (${fmtTzFull(now, c.tz, lang)})`}>
            <img className="wc-flag" src={flagUrl(c.country)} alt={c.country} onError={hideImg} />
            <span className="wc-city">{city}</span>
            {c.tz !== base.tz && <span className="wc-offset">{fmtOffsetFrom(now, base.tz, c.tz)}</span>}
            <span className="wc-time">
              {dayDiff && <span className="wc-day">{dayDiff}</span>}
              {fmtTime(now, c.tz)}
            </span>
          </div>
        )
      })}
    </div>
  )
}
