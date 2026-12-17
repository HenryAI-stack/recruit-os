// src/components/FormattedText.jsx
// Renders free text (e.g. a pasted job posting) readably: blank lines become
// paragraphs, single line breaks are kept, "- / • / * / 1." lines become lists
// and short lines ending in ":" become small headings. Plain text only, no HTML
// is interpreted.

const BULLET_RE   = /^\s*(?:[-–—•·*▪◦●■►✓✔]|\u2022)\s+(.*)$/
const NUMBERED_RE = /^\s*(\d{1,2})[.)]\s+(.*)$/
const INLINE_BULLET_RE = /\s+[•·▪●■►✓✔]\s+/

// Text pasted without any line breaks but with inline bullets ("… • a • b")
// is split into lines so the bullets become a list.
function normalise(text) {
  let t = String(text || '').replace(/\r\n?/g, '\n')
  if (!t.includes('\n') && INLINE_BULLET_RE.test(t)) {
    t = t.replace(/\s+([•·▪●■►✓✔])\s+/g, '\n$1 ')
  }
  return t.trim()
}

function isHeading(line) {
  const s = line.trim()
  return s.length > 1 && s.length <= 80 && s.endsWith(':') && !BULLET_RE.test(s) && !NUMBERED_RE.test(s)
}

// Turns the text into blocks: { type:'p', lines }, { type:'ul'|'ol', items }, { type:'h', text }
export function parseBlocks(text) {
  const blocks = []
  let cur = null
  const flush = () => { if (cur) { blocks.push(cur); cur = null } }

  for (const raw of normalise(text).split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim()) { flush(); continue }

    const b = line.match(BULLET_RE)
    const n = !b && line.match(NUMBERED_RE)
    if (b || n) {
      const type = b ? 'ul' : 'ol'
      if (!cur || cur.type !== type) { flush(); cur = { type, items: [] } }
      cur.items.push((b ? b[1] : n[2]).trim())
      continue
    }
    // An indented line right after a list item continues that item.
    if (cur && (cur.type === 'ul' || cur.type === 'ol') && /^\s{2,}\S/.test(raw)) {
      cur.items[cur.items.length - 1] += ' ' + line.trim()
      continue
    }
    if (isHeading(line)) { flush(); blocks.push({ type: 'h', text: line.trim() }); continue }

    if (!cur || cur.type !== 'p') { flush(); cur = { type: 'p', lines: [] } }
    cur.lines.push(line.trim())
  }
  flush()
  return blocks
}

// One-line preview for cards (whitespace and bullets collapsed).
export function previewText(text, max = 100) {
  const flat = normalise(text)
    .split('\n')
    .map(l => l.replace(BULLET_RE, '$1').replace(NUMBERED_RE, '$2').trim())
    .filter(Boolean)
    .join(' · ')
  return flat.length > max ? flat.substring(0, max).trimEnd() + '…' : flat
}

export default function FormattedText({ text, fontSize = 13, color = '#555', style }) {
  const blocks = parseBlocks(text)
  if (!blocks.length) return null
  const gap = Math.round(fontSize * 0.7)
  return (
    <div style={{ fontSize, color, lineHeight: 1.7, overflowWrap: 'anywhere', ...style }}>
      {blocks.map((bl, i) => {
        const mt = i === 0 ? 0 : gap
        if (bl.type === 'h') {
          return <div key={i} style={{ marginTop: i === 0 ? 0 : gap + 4, fontWeight: 600, color: '#333' }}>{bl.text}</div>
        }
        if (bl.type === 'ul' || bl.type === 'ol') {
          const Tag = bl.type
          return (
            <Tag key={i} style={{ margin: `${mt}px 0 0`, paddingLeft: fontSize * 1.5 }}>
              {bl.items.map((it, j) => <li key={j} style={{ marginBottom: 2 }}>{it}</li>)}
            </Tag>
          )
        }
        return (
          <p key={i} style={{ margin: `${mt}px 0 0` }}>
            {bl.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{l}</span>)}
          </p>
        )
      })}
    </div>
  )
}
