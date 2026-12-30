// src/lib/jobExport.js
// Per-job export for Microsoft 365 Copilot: one Word file with every candidate of a job posting,
// plus each candidate's CV (decrypted), uploaded to the SharePoint target from Settings:
//
//   <library>/<base folder>/<Job title (Location)>/
//       <Job title> – Kandidaten.docx
//       CV/<Last, First> – CV.pdf …
//
// The Word file is written for Copilot as much as for people: a short reading guide, an overview
// table, then one section per candidate with labelled facts, notes and every interview.
// `docx` is imported dynamically, so it only downloads when someone exports.

import { STATUS_DISPLAY, TYPE_DISPLAY } from './i18n.jsx'
import { loadResume } from './resume.js'
import { resolveTarget, uploadFile, getFolder, safeName, splitFolder } from './msgraph.js'

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const MIME = { pdf: 'application/pdf', docx: DOCX_MIME, doc: 'application/msword' }
const STATUS_ORDER = ['Ausgewählt', 'Technisches Gespräch', 'Erstgespräch', 'Eingegangen', 'Abgelehnt']

const L = {
  de: {
    docTitle: t => `Bewerbungsprozess: ${t}`,
    generated: d => `Export aus RecruitOS vom ${d}. Momentaufnahme – RecruitOS bleibt die Quelle der Wahrheit; ein neuer Export ersetzt diese Datei.`,
    guide: 'Aufbau: zuerst die Stelle, dann eine Übersichtstabelle aller Bewerber, danach ein Abschnitt pro Bewerber mit Kontaktdaten, Status, Notizen und allen Gesprächen (Datum, Art, Status, Bewertung 1–5, Feedback). Die Lebensläufe liegen im Unterordner „CV“; der Dateiname steht beim jeweiligen Bewerber.',
    confidential: 'Vertraulich: ', confidentialText: 'personenbezogene Bewerberdaten. Gesprächsnotizen sind Notizen der Interviewer, keine Zitate der Bewerber.',
    job: 'Stelle', title: 'Titel', dept: 'Abteilung', location: 'Standort', jobStatus: 'Status der Stelle', open: 'offen', closed: 'geschlossen',
    created: 'Angelegt am', description: 'Beschreibung', links: 'Links',
    overview: 'Übersicht', count: n => `${n} Bewerber.`,
    colName: 'Name', colStatus: 'Status', colApplied: 'Beworben am', colInterviews: 'Gespräche', colRating: 'Ø Bewertung', colCv: 'Lebenslauf',
    candidates: 'Bewerber', status: 'Status', applied: 'Beworben am', email: 'E-Mail', phone: 'Telefon', mobile: 'Mobil',
    address: 'Adresse', birthday: 'Geburtsdatum', cv: 'Lebenslauf (Datei)', noCv: 'kein Lebenslauf hinterlegt', avg: 'Ø Bewertung',
    notes: 'Notizen', decisionNotes: 'Notizen zur Entscheidung', interviews: n => `Gespräche (${n})`, noInterviews: 'Noch keine Gespräche.',
    interviewer: 'Interviewer', ivStatus: 'Status', rating: 'Bewertung', feedback: 'Feedback',
    ivStatuses: { planned: 'geplant', done: 'durchgeführt', noshow: 'nicht erschienen' },
    noDate: 'ohne Datum', none: 'keine', yes: 'ja',
    fileSuffix: 'Kandidaten',
  },
  en: {
    docTitle: t => `Recruitment process: ${t}`,
    generated: d => `Exported from RecruitOS on ${d}. Snapshot – RecruitOS remains the source of truth; a new export replaces this file.`,
    guide: 'Structure: the job posting first, then an overview table of all candidates, then one section per candidate with contact details, status, notes and every interview (date, type, status, rating 1–5, feedback). The CVs are in the "CV" subfolder; the file name is listed with each candidate.',
    confidential: 'Confidential: ', confidentialText: 'personal applicant data. Interview notes are the interviewers\' notes, not quotes from the candidates.',
    job: 'Job posting', title: 'Title', dept: 'Department', location: 'Location', jobStatus: 'Posting status', open: 'open', closed: 'closed',
    created: 'Created', description: 'Description', links: 'Links',
    overview: 'Overview', count: n => `${n} candidates.`,
    colName: 'Name', colStatus: 'Status', colApplied: 'Applied', colInterviews: 'Interviews', colRating: 'Avg. rating', colCv: 'CV',
    candidates: 'Candidates', status: 'Status', applied: 'Applied', email: 'Email', phone: 'Phone', mobile: 'Mobile',
    address: 'Address', birthday: 'Birthday', cv: 'CV (file)', noCv: 'no CV on file', avg: 'Avg. rating',
    notes: 'Notes', decisionNotes: 'Decision notes', interviews: n => `Interviews (${n})`, noInterviews: 'No interviews yet.',
    interviewer: 'Interviewer', ivStatus: 'Status', rating: 'Rating', feedback: 'Feedback',
    ivStatuses: { planned: 'planned', done: 'completed', noshow: 'no-show' },
    noDate: 'no date', none: 'none', yes: 'yes',
    fileSuffix: 'Candidates',
  },
}

// Same rule as getIvStatus() in the views: ivStatus, falling back to the legacy boolean `done`.
const ivStatus = iv => ['planned', 'done', 'noshow'].includes(iv.ivStatus) ? iv.ivStatus : iv.done ? 'done' : 'planned'

function fmtDate(s, lang) {
  if (!s) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(s))
  if (!m) return String(s)
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  const day = d.toLocaleDateString(lang === 'de' ? 'de-AT' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  return m[4] ? `${day}, ${m[4]}:${m[5]}` : day
}

const fullName  = c => [c.lastName, c.firstName].filter(Boolean).join(', ') || '?'
const extOf     = name => { const m = /\.([a-z0-9]{1,6})$/i.exec(name || ''); return m ? m[1].toLowerCase() : 'pdf' }
export const cvFileName = (c, resumeName) => `${safeName(fullName(c), 'Kandidat')} – CV.${extOf(resumeName || c.resumeName)}`
export const jobFolderName = job => safeName(job.location ? `${job.title} (${job.location})` : job.title, 'Stelle')
export const docFileName = (job, lang) => `${safeName(job.title, 'Stelle')} – ${L[lang === 'en' ? 'en' : 'de'].fileSuffix}.docx`

/** Pure: everything the document shows, in order. */
export function buildJobModel(job, candidates, interviews, lang = 'de') {
  const cands = candidates.filter(c => c.jobId === job.id).map(c => {
    const ivs = interviews.filter(i => i.candidateId === c.id)
      .sort((a, b) => String(a.scheduledAt || '').localeCompare(String(b.scheduledAt || '')))
    const rated = ivs.filter(i => ivStatus(i) === 'done' && i.rating > 0)
    const avg = rated.length ? rated.reduce((s, i) => s + i.rating, 0) / rated.length : 0
    return { c, ivs, avg }
  }).sort((a, b) =>
    (STATUS_ORDER.indexOf(a.c.status) + 1 || 9) - (STATUS_ORDER.indexOf(b.c.status) + 1 || 9)
    || b.avg - a.avg || fullName(a.c).localeCompare(fullName(b.c)))
  return { job, cands, lang: lang === 'en' ? 'en' : 'de', generatedOn: new Date().toISOString().slice(0, 10) }
}

/** Builds the .docx → Blob. */
export async function buildJobDocx(model) {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } = await import('docx')
  const l = L[model.lang]
  const st = STATUS_DISPLAY[model.lang]; const ty = TYPE_DISPLAY[model.lang]
  const { job } = model
  const out = []
  const h = (text, heading) => out.push(new Paragraph({ text, heading, spacing: { before: 240, after: 80 } }))
  const p = (runs, opts = {}) => out.push(new Paragraph({ children: Array.isArray(runs) ? runs : [new TextRun(String(runs))], spacing: { after: 60 }, ...opts }))
  const label = (k, v) => { if (v !== undefined && v !== null && String(v).trim() !== '') p([new TextRun({ text: `${k}: `, bold: true }), new TextRun(String(v))]) }
  const textBlock = (text, prefix) => {
    const lines = String(text || '').split('\n').map(s => s.trim()).filter(Boolean)
    lines.forEach((line, i) => p(i === 0 && prefix ? [new TextRun({ text: `${prefix}: `, bold: true }), new TextRun(line)] : [new TextRun(line)]))
  }
  const stars = r => r > 0 ? `${'★'.repeat(Math.round(r))}${'☆'.repeat(5 - Math.round(r))} (${Number.isInteger(r) ? r : r.toFixed(1)}/5)` : ''
  const cell = (text, bold = false) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: String(text || '–'), bold })] })] })

  out.push(new Paragraph({ text: l.docTitle(job.title), heading: HeadingLevel.TITLE }))
  p(l.generated(fmtDate(model.generatedOn, model.lang)))
  p(l.guide)
  p([new TextRun({ text: l.confidential, bold: true }), new TextRun(l.confidentialText)])

  h(l.job, HeadingLevel.HEADING_1)
  label(l.title, job.title)
  label(l.dept, job.dept)
  label(l.location, job.location)
  label(l.jobStatus, job.isOpen ? l.open : l.closed)
  label(l.created, fmtDate(job.createdAt, model.lang))
  if (job.desc) textBlock(job.desc, l.description)
  if (job.links?.length) label(l.links, job.links.map(k => `${k.label}: ${k.url}`).join(' · '))

  h(l.overview, HeadingLevel.HEADING_1)
  p(l.count(model.cands.length))
  if (model.cands.length) {
    out.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ tableHeader: true, children: [l.colName, l.colStatus, l.colApplied, l.colInterviews, l.colRating, l.colCv].map(x => cell(x, true)) }),
        ...model.cands.map(({ c, ivs, avg }) => new TableRow({ children: [
          cell(fullName(c)), cell(st[c.status] || c.status), cell(fmtDate(c.appliedAt, model.lang)),
          cell(String(ivs.length)), cell(avg ? avg.toFixed(1) : ''), cell(c.hasResume ? l.yes : ''),
        ] })),
      ],
    }))
  }

  h(l.candidates, HeadingLevel.HEADING_1)
  for (const { c, ivs, avg } of model.cands) {
    h(fullName(c), HeadingLevel.HEADING_2)
    label(l.status, st[c.status] || c.status)
    label(l.applied, fmtDate(c.appliedAt, model.lang))
    label(l.email, c.email)
    label(l.phone, c.phone)
    label(l.mobile, c.mobile)
    label(l.address, c.address)
    label(l.birthday, fmtDate(c.birthday, model.lang))
    label(l.avg, stars(avg))
    label(l.cv, c.hasResume ? `CV/${cvFileName(c)}` : l.noCv)
    if (c.notes) textBlock(c.notes, l.notes)
    if (c.decisionNotes) textBlock(c.decisionNotes, l.decisionNotes)
    p([new TextRun({ text: l.interviews(ivs.length), bold: true }), ...(ivs.length ? [] : [new TextRun(` ${l.noInterviews}`)])])
    for (const iv of ivs) {
      h(`${fmtDate(iv.scheduledAt, model.lang) || l.noDate} – ${ty[iv.type] || iv.type || ''}`, HeadingLevel.HEADING_3)
      label(l.interviewer, iv.interviewer)
      label(l.ivStatus, l.ivStatuses[ivStatus(iv)])
      label(l.rating, stars(iv.rating))
      if (iv.feedback) textBlock(iv.feedback, l.feedback)
    }
  }

  const doc = new Document({
    creator: 'RecruitOS',
    title: l.docTitle(job.title),
    description: 'RecruitOS export for Microsoft 365 Copilot',
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [{ children: out }],
  })
  return Packer.toBlob(doc)
}

/**
 * Builds the Word file, decrypts every CV and uploads all of it to SharePoint.
 * onProgress({ step, done, total, name }) — step: 'target' | 'docx' | 'cv'.
 * Returns { folderUrl, docUrl, cvs, failed: [{ name, error }] }. A failing CV doesn't stop the rest.
 */
export async function exportJobToSharePoint({ job, candidates, interviews, sharepoint, lang, onProgress = () => {} }) {
  onProgress({ step: 'target' })
  const target = await resolveTarget(sharepoint)
  const base = [...splitFolder(sharepoint.folder), jobFolderName(job)]

  const model = buildJobModel(job, candidates, interviews, lang)
  onProgress({ step: 'docx' })
  const blob = await buildJobDocx(model)
  const docItem = await uploadFile(target.driveId, [...base, docFileName(job, lang)], blob, DOCX_MIME)

  const withCv = model.cands.filter(x => x.c.hasResume).map(x => x.c)
  const failed = []
  let cvs = 0
  for (let i = 0; i < withCv.length; i++) {
    const c = withCv[i]
    onProgress({ step: 'cv', done: i, total: withCv.length, name: fullName(c) })
    try {
      const r = await loadResume(c.id)
      if (!r) throw new Error('not found')
      await uploadFile(target.driveId, [...base, 'CV', cvFileName(c, r.filename)], r.bytes, MIME[extOf(r.filename)] || 'application/octet-stream')
      cvs++
    } catch (e) {
      console.error('[export] CV upload failed:', c.id, e)
      failed.push({ name: fullName(c), error: e?.message || String(e) })
    }
  }
  onProgress({ step: 'cv', done: withCv.length, total: withCv.length })
  const folder = await getFolder(target.driveId, base).catch(() => null)
  return { folderUrl: folder?.webUrl || target.driveWebUrl, docUrl: docItem?.webUrl, cvs, failed, candidates: model.cands.length }
}
