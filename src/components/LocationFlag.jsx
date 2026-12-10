// src/components/LocationFlag.jsx
// Small country flag for a job's free-text location, like PeopleOS shows next to a person's location.
// Renders nothing when no country is recognised (e.g. "Remote"). The flag is derived on the fly from
// the (encrypted) location field, so nothing new is stored.
import { getCountryCode, flagUrl } from '../lib/locationFlag.js'

// A blocked flag CDN shouldn't leave a broken-image icon.
const hideImg = e => { e.currentTarget.style.display = 'none' }

export default function LocationFlag({ location, height = 15, style }) {
  const code = getCountryCode(location)
  if (!code) return null
  return (
    <img src={flagUrl(code)} alt={code} title={code} onError={hideImg}
      style={{ width: height * 4 / 3, height, objectFit:'cover', borderRadius:2, flexShrink:0, verticalAlign:'middle', ...style }} />
  )
}
