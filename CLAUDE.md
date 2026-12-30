# CLAUDE.md

Guidance for Claude Code (or any Claude session) working in this repository.

## What this is

**RecruitOS** — a single-user Applicant Tracking System (ATS). It tracks job postings, candidates, interviews, and an archive of closed positions, with resume upload + AI-assisted data extraction.

Design goal (from the project brief): the whole system runs **entirely on GitHub with no separate backend/database**, and **all personal data is encrypted** before it's ever written to storage.

## Architecture

There is no server. The app is a static React SPA hosted on GitHub Pages that talks directly to two external APIs from the browser:

```
Browser (React SPA)
  ├─ Google Sign-In  → Firebase Authentication (identity only — one allowlisted email)
  ├─ Read/write data → GitHub Contents API → a PRIVATE "data" repo (AES-256-GCM encrypted JSON blobs)
  └─ Resume uploads  → same private data repo, under data/resumes/ (also encrypted)
```

- **Two GitHub repos are involved**: this app repo (code, deployed via Pages) and a separate **private** data repo (e.g. `recruit-os-data`) that holds only encrypted files. Never assume they're the same repo.
- **No database.** Every "collection" (`jobs`, `candidates`, `interviews`, `archives`, `notes`) is a single encrypted JSON file (`<name>.enc`) in the data repo, read/written wholesale via the GitHub Contents API (`src/lib/github-storage.js`). There's no partial update — `saveCollection` overwrites the whole file each time.
- **Auth is a single-user allowlist**, not multi-tenant. `src/lib/auth.js` signs the user out immediately if their Google email doesn't match `VITE_ALLOWED_EMAIL`. Don't build multi-user assumptions into new features unless asked.
- **Client-side encryption only, passphrase-based.** After Google sign-in, `src/views/UnlockPage.jsx` asks for a passphrase. `src/lib/crypto.js` derives the AES-256-GCM data key from it via PBKDF2 (600k iterations, fixed salt `'recruit-os-v2-data'` so every device gets the same key). `data/meta.enc` in the data repo verifies the passphrase. Encryption/decryption happens in the browser before anything touches the GitHub API.
- **No secrets in the build; keys in a central vault.** The GitHub token and OpenRouter key are stored centrally in `public/vault.json` of the app repo (served by Pages), encrypted with a key derived from the passphrase (PBKDF2-SHA256, 2M iterations, random salt; `src/lib/vault.js`). The app commits that file itself via the Contents API, so the token needs Contents read/write on **both** the data repo and the app repo. Any device needs only Google login + passphrase. At runtime the keys live only in memory (`session.js`). A per-device `localStorage` vault from the previous version is moved to the central vault on first unlock. Never reintroduce a `VITE_*` variable for a secret: the app repo and Pages site are public.
- **Legacy v1 data** (key from the old `VITE_ENCRYPTION_SECRET`, salt `'recruit-os-v1'`, 100k iterations) is re-encrypted once by `migrateLegacy()` during first setup (done for the live data in Dec 2026).

### Security model (be aware, don't "fix" silently)

The app repo and the GitHub Pages site are **public**, so anything Vite inlines (`VITE_*`) is readable by anyone. Only non-secret config may be built in (Firebase web config, data repo owner/name, allowed email). The Google allowlist only gates the UI; real protection comes from the passphrase (data + the public, encrypted `vault.json`) and the data repo being private. Because `vault.json` is public, the passphrase must be long (min. 16 chars enforced at setup) — offline guessing is the main attack. `loadCollection` throws on any error except 404: falling back to `[]` would let the next save overwrite real data.

## Tech stack

- React 18 + Vite 5 (no TypeScript, no React Router — views are switched via `useState` in `src/App.jsx`)
- Firebase Auth (`firebase` SDK) — Google Sign-In only
- `pdfjs-dist` + `mammoth` — client-side PDF/DOCX text extraction from uploaded resumes
- AI features (resume field extraction, interview questions, text improvement) call out via `src/lib/ai.js`. With `VITE_AI_PROXY_URL` (set in `deploy.yml`) they go through the **AI proxy shared with PeopleOS** (Vercel function in `HenryAI-stack/people-os` → `ai-proxy/`, holds the OpenRouter key, verifies the Firebase ID token + allowed email; its `FIREBASE_PROJECT_ID` lists both apps' Firebase projects). Reason: the company network blocks `openrouter.ai`. The proxy forwards only `model`/`max_tokens`/`messages`/`reasoning` (no `response_format`). Without a proxy URL, calls go to OpenRouter directly with the key from the vault.
- Plain CSS (`src/index.css`, utility-style classes like `.btn`, `.field`, `.table`, `.badge`) + inline styles in components — no CSS framework
- i18n: hand-rolled DE/EN dictionary in `src/lib/i18n.jsx` via a `useT()` hook; German is the primary/default language, English is the secondary

## Key files

| File | Purpose |
|---|---|
| `src/App.jsx` | App shell: auth gate, collection loading, view routing, persist helpers |
| `src/lib/auth.js` | Firebase init + Google login + `VITE_ALLOWED_EMAIL` allowlist check |
| `src/lib/crypto.js` | AES-256-GCM encrypt/decrypt (PBKDF2 key derivation from the passphrase) |
| `src/lib/session.js` | In-memory unlocked secrets (+ reading the old per-device vault for migration) |
| `src/lib/vault.js` | Central passphrase-encrypted key vault (`public/vault.json`): fetch, open, seal, publish |
| `src/lib/unlock.js` | Passphrase unlock, first-time setup, one-time v1→v2 re-encryption |
| `src/lib/github-api.js` | Shared GitHub Contents API client (token from session) |
| `src/lib/github-storage.js` | CRUD for `jobs`/`candidates`/`interviews`/`archives`/`notes` via GitHub Contents API |
| `src/lib/resume.js` | Encrypted resume upload/download/delete + PDF/DOCX text extraction |
| `src/lib/ai.js` | OpenRouter-backed AI helpers (extraction, question generation, text improvement) |
| `src/lib/i18n.jsx` | DE/EN translation dictionary + `useT()` hook |
| `src/lib/appSettings.js` | Encrypted cross-device settings in `data/settings.enc` (Graph token, export target) |
| `src/lib/msgraph.js` | Microsoft Graph: pasted Graph Explorer token (JWT info, scopes, expiry), OneDrive/SharePoint target resolution, uploads |
| `src/lib/jobExport.js` | Per-job "Export for Copilot": Word file (`docx`, lazy-loaded) + decrypted CVs → `<folder>/<Job (Location)>/` and `CV/` |
| `src/lib/peopleOs.js` | "Send to PeopleOS": writes a selected candidate (details, photo, CV) into PeopleOS's data repo, encrypted with PeopleOS's key |
| `src/lib/healthChecks.js` | Settings → Connections: live checks for Firebase, data repo, vault, AI proxy, Graph token, export target |
| `src/views/*.jsx` | `Dashboard`, `JobsView`, `CandidatesView`, `InterviewsView`, `ArchiveView`, `NotesView`, `SettingsView`, `LoginPage` |
| `src/components/*.jsx` | Reusable UI: `Sidebar`, `Icon`, `Badge`, `PhotoUpload`, `DateField`, `ResumeUpload` |
| `vite.config.js` | Sets Vite `base` — **must match the app repo name** for GitHub Pages routing to work |
| `.github/workflows/deploy.yml` | CI: build with injected secrets → deploy to GitHub Pages on push to `main` |
| `INSTALLATION.md` | German step-by-step setup guide (Firebase, PAT, secrets, Pages) — the source of truth for setup order |

## Microsoft Graph / export

- The Graph Explorer token (~1 h lifetime) and the export target live in `data/settings.enc` (data key), **not** in `vault.json`: an hourly token change would otherwise be a commit to the public app repo plus a Pages redeploy. `vault.json` keeps only the keys needed before the data can be read.
- Default export target: the user's OneDrive (`/me/drive`), folder `Documents/Recruitment` (needs `Files.ReadWrite`). A SharePoint site (+ optional library) can be chosen instead (needs `Sites.ReadWrite.All`).
- Export replaces existing files (OneDrive/SharePoint keep versions). Files > 4 MB use an upload session.

## Hand-over to PeopleOS

- PeopleOS (`HenryAI-stack/people-os`) is Max's people-leader app with the same no-backend pattern, but its data repo (default `HenryAI-stack/people-os-data`) is encrypted with **crypto-js passphrase AES** (`CryptoJS.AES.encrypt(json, VITE_ENCRYPTION_SECRET)`), not our AES-GCM. `src/lib/peopleOs.js` uses crypto-js (lazy chunk) to match.
- Candidate detail shows "An PeopleOS senden" for status `Ausgewählt`. It writes `cvs/<personId>.bin` first, then upserts the person in `direct-reports.json` (whole file, sha-checked, re-merged on 409). Only personal details, photo (shrunk to 200px like PeopleOS) and CV go over: never interviews, ratings, notes or questions. The PeopleOS record gets `source: 'recruit-os'`, `recruitCandidateId`, `cv: { path, filename, mimeType, size }`; the candidate gets `peopleOs: { personId, sentAt }`. Re-sending updates only the transferred, non-empty fields.
- CV format (shared with people-os `src/lib/cv.js`, change both together): binary = raw bytes of CryptoJS's OpenSSL output of `[u32 header length][JSON {filename, mimeType}][file bytes]`.
- Config in `data/settings.enc` → `peopleOs: { owner, repo, branch, secret, token }` (Settings → PeopleOS). Empty token = the vault's GitHub token, which then needs Contents RW on the PeopleOS data repo. A wrong key aborts before any write.

## Data model

Collections are arrays of plain objects, each with `id` (`crypto.randomUUID()`), `createdAt`/`updatedAt` timestamps. Notable fields:
- **Candidates**: `status` drives the pipeline (`Eingegangen → Erstgespräch → Technisches Gespräch → Ausgewählt/Abgelehnt`); status is auto-derived (upgraded, never downgraded) from the interview type added, via `deriveStatus()` in `CandidatesView.jsx`.
- **Candidates**: `decisionNotes` (string, "Notizen" button + list column) holds comments on the decision. It is separate from `notes` (first impressions), which the CV import overwrites and the question generator sends to the AI. It is part of the Copilot export, but not of the PeopleOS hand-over.
- **Interviews**: status uses `ivStatus` (`planned`/`done`/`noshow`) with a fallback to a legacy boolean `done` field for backward compatibility — keep both readable when touching this code (see `getIvStatus()`).
- **Archive**: archiving a job moves the job + its candidates + their interviews into one `archives` entry and removes them from the active collections; restoring reverses this.
- Resumes are stored separately per candidate at `data/resumes/<candidateId>.enc`, not inside the candidate record itself. Since Dec 2026 the file is binary: `ROS1` + AES-GCM (iv + ciphertext) of `[u32 name length][UTF-8 filename][file bytes]`, uploaded as ~1.33× the file size. Older resumes are text (base64 of encrypted JSON `{filename, base64 data}`, ~2.4× the file size on upload, which made GitHub answer large CVs with 500); `loadResume` reads both. `ghPut` retries 409/5xx up to 3 times with a fresh sha and adds GitHub's error message to the thrown error.

## Environment variables

Required at build time (GitHub Actions secrets → injected as `VITE_*`), all non-secret:

`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_GITHUB_OWNER`, `VITE_GITHUB_REPO` (the **data** repo name), `VITE_ALLOWED_EMAIL`, plus `VITE_AI_PROXY_URL` (hardcoded in `deploy.yml`, not a secret). The one-time v1 migration is done; `VITE_LEGACY_ENCRYPTION_SECRET` is no longer built in (the setup screen asks for the old secret if ever needed).

The GitHub token (fine-grained, Contents read/write on the data repo and the app repo), the OpenRouter key and the passphrase are entered in the app, never in env vars.

For local dev, put these in a `.env.local` (gitignored).

## Commands

```bash
npm install       # deps
npm run dev       # local dev server (vite)
npm run build     # production build → dist/
npm run preview   # preview the production build locally
```

There is no test suite and no linter configured — don't assume `npm test` or `npm run lint` exist.

## Deployment

Push to `main` → `.github/workflows/deploy.yml` builds with the secrets above and deploys `dist/` to GitHub Pages via `actions/deploy-pages`. If you rename the app repo, update `base` in `vite.config.js` to match or the deployed app 404s on refresh/deep links.

## Things to watch for

- `src/components/ResumeUpload.jsx` and `src/views/Resumeupload.jsx` are near-duplicate components with slightly different props/behavior (`onNotesExtracted` vs `onDataExtracted`) — check which one a view actually imports before editing; don't assume changes to one apply to both.
- Large file handling (resume uploads, base64 encoding in `crypto.js` and `resume.js`) is deliberately chunked (8 KB) to avoid `Maximum call stack size exceeded` from spreading large `Uint8Array`s — keep that pattern for any new binary-handling code.
- `saveCollection` writes the entire collection file every time (no diffing) — be mindful of this when adding features that update collections frequently (e.g. avoid a save-per-keystroke).
- Both German and English strings exist for most UI text; when adding UI, add both `de` and `en` entries in `src/lib/i18n.jsx` rather than hardcoding a string.
