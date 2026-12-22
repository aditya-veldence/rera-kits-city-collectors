# Hyderabad RERA kit (TG-RERA) — Greater Hyderabad

Portal: [rerait.telangana.gov.in/SearchList/Search](https://rerait.telangana.gov.in/SearchList/Search)

**Listing pull scope (default):**

| Districts | Project types |
|-----------|----------------|
| Hyderabad, **Ranga Reddy**, **Medchal-Malkajgiri** | Residential, **Mixed Development (Residential & Commercial)**, **Residential - TGHB** |

Commercial and Plotted Development are **not** pulled unless you add them to `TG_PROJECT_TYPES`.  
Override districts: `TG_DISTRICTS=Hyderabad,Ranga Reddy,Sangareddy` (comma-separated, portal labels).

Downstream goal: **2026 new launches** with full project archive (details + PDFs).

## Data location (D: drive)

All listings, progress, project archives, and CAPTCHA temp files default to:

```text
D:\rera-data\hyderabad\
  lists\           tg-listings.json, progress, approved-2026.json
  projects-2026\   per-project PDFs (when wave 2 exists)
  tmp\             OCR scratch PNGs
D:\rera-data\tmp\  Windows TEMP/TMP during runs (via .bat)
```

Override: set `TG_DATA_ROOT` before running (e.g. `E:\my-rera\hyderabad`).  
Scripts and `node_modules` stay in this kit folder on C: (small).

## Setup

1. Node 20+ and **Google Chrome** (Playwright uses `channel: "chrome"`).
2. `npm install` in this folder.
3. Optional but recommended: [Tesseract OCR](https://github.com/UB-Mannheim/tesseract/wiki) at `C:\Program Files\Tesseract-OCR\tesseract.exe` (or set `TESSERACT_PATH`) — same as MahaRERA kits.
4. Optional: same **screen-region-capture** `Capture-Region.ps1` path as Maha (`MAHA_CAPTCHA_SUBMIT_SCRIPT` / `TG_CAPTCHA_SUBMIT_SCRIPT`) if in-page **Search** click fails.

## Publish to Vercel

| Goal | Command | Notes |
|------|---------|--------|
| **Browse list on site** | `Publish-TG-2026-Vercel.bat` | Copies `tg-2026-project-list.json` + `index.html` → `apps/client-workspace/public/clients/nivasa/tg-rera-2026/`. Deploy **client-workspace** (root `apps/client-workspace` on Vercel). URL: `/clients/nivasa/tg-rera-2026/` |
| **Host extracts on Blob** | `Upload-TG-2026-Blob.bat` | Needs `BLOB_READ_WRITE_TOKEN` in `apps/client-workspace/.env.local`. ~130 MB (JSON/HTML/md per project). |
| **All PDFs on Blob** | `node scripts/upload-tg-2026-blob.js --pdfs` | ~5–6 GB first run; use `--incremental` after. |
| **Daily fetch + Blob** | `Daily-TG-2026-Sync.bat` | See [Daily sync](#daily-sync-blob) below. |

Do **not** commit `D:\rera-data\hyderabad\projects-2026` to git — too large. List-only deploy is ~100 KB.

## Daily sync (Blob)

TG-RERA needs **Playwright + CAPTCHA on your PC** — this is not a headless GitHub Action. Run once per day on the machine that has `D:\rera-data\hyderabad` and Chrome.

**What runs**

| Step | Script phase | Incremental? |
|------|----------------|---------------|
| Rebuild `approved-2026.json` from enrich cache | `rebuild-approved-from-enrich.js` | yes |
| Download new PrintPreview + PDFs | `fetch-tg-details.js` wave 1 & 2 | skips `wave1Done` / `wave2Done` |
| Folder layout + lists | organize → index → write → publish | only new/changed |
| Vercel Blob | `upload-tg-2026-blob.js --incremental --pdfs` | skips unchanged bytes |

**Commands**

```bat
cd rera-kits\hyderabad
Daily-TG-2026-Sync.bat
```

or `npm run daily-2026`. Logs: `D:\rera-data\hyderabad\lists\logs\daily-sync-YYYYMMDD.log`.

**Flags** (append to the `.bat` or `node scripts/daily-tg-2026-sync.js`):

- `--with-pull` — resume listing pull, then reexport (use weekly; many CAPTCHAs).
- `--with-enrich` — full enrich pass instead of cache-only rebuild.
- `--skip-fetch` — Blob/list refresh only (no browser).
- `--skip-blob` / `--skip-publish` — local archive only.
- `--full-blob` — re-upload every file (default is `--incremental`).

**Token:** `RERA_DOCS_READ_WRITE_TOKEN` in `apps/client-workspace/.env.local` (same as manual upload). The job also publishes `tg-2026-blob-index.json` to Blob after each run.

**Email report**

After each run, an email is sent if `apps/client-workspace/.env.local` contains:

- `TG_SYNC_EMAIL_TO` — comma-separated recipients  
- `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS`  
- `TG_SYNC_EMAIL_FROM` (optional; defaults to `SMTP_USER`)

The message includes: **how many new projects** in the approved list (since last run), **project names**, **newly archived** this run, and **Blob upload success/failure** (upload/skip/fail counts). Disable with `TG_SYNC_EMAIL_DISABLE=1` or `--skip-email`.

**Task Scheduler (Windows)**

PowerShell (run as your user):

```powershell
cd rera-kits\hyderabad
.\scripts\register-tg-daily-task.ps1 -Time "02:00"
```

This sets **Start when available** — if the laptop was off at 2:00 AM, the job runs **soon after you log in**. Uses `Daily-TG-2026-Sync.bat` (log + email). Stay logged in if CAPTCHA may be required.

For **new projects** on the portal you still need periodic `--with-pull` + `--with-enrich` (e.g. Sunday); the daily job only fetches projects already in `approved-2026.json` that are not yet archived.

## Get started (today)

| Step | Action | Output |
|------|--------|--------|
| 1 | Double-click **`Probe-Hyderabad.bat`** | `lists/tg-listings.json` (1 page) + `lists/tg-probe-sample.json` |
| 2 | Review probe sample; fix CAPTCHA in Chrome if Tesseract was wrong | |
| 3 | **`Fetch-Hyderabad.bat`** for all pages + 2026 scope pass | `lists/tg-listings.json`, `lists/approved-2026.json` |

Terminal:

```bat
cd rera-kits\hyderabad
npm install
npm run probe
npm run pull
npm run scope
```

## Flow (built vs planned)

```
Phase 1  pull-tg-rera-listings.js     [built]  Playwright + CAPTCHA (Maha-style)
         -> lists/tg-listings.json, lists/tg-pull-progress.json

Phase 2  enrich-tg-scope-2026.js      [built]  Approved Date from PrintPreview → 2026 only
         -> lists/approved-2026.json  (not listing last_modified)

Phase 3  fetch-tg-details.js           [built]  **approved-2026.json only** (full details + PDFs)
         Wave 1  PrintPreview HTML → D:\rera-data\hyderabad\projects-2026\<id>-<slug>\extract\
         Wave 2  PDFs via GetUserDocumentFileContent → brochure/, legal/, certificates/, …
```

## CAPTCHA (replicated from Maha)

| Env | Default | Effect |
|-----|---------|--------|
| `TG_CAPTCHA_AUTO_SUBMIT` | `1` | Set `0` to type CAPTCHA and click Search yourself |
| `TG_CAPTCHA_RETRIES` | `5` | Refresh image and retry on failure |
| `TESSERACT_PATH` | auto | OCR on `#captchaImage` |
| `TG_CAPTCHA_SUBMIT_SCRIPT` | same as Maha | PowerShell fallback to click Search |

Chrome opens **maximized**. Wrong OCR: edit the box, click **Search** — the script waits and retries on the next attempt.

## Scope rule (2026)

Uses **Date of Registration** from the portal only — **not** proposed completion dates or RERA number segments.

`build-tg-approved-2026.js` currently includes only projects whose registration date appears on the **search grid**. Many rows will lack it until **enrich-tg-registration.js** is added (same role as `enrich-maha-registration.js`).

## Run flags

- `Fetch-Hyderabad.bat --fresh` — reset `lists/tg-pull-progress.json` and re-pull.
- `Fetch-Hyderabad.bat --pull-only` — listings only, skip scope build.
- `npm run pull -- --limit-pages=3` — cap pagination for testing.
- `TG_PROJECT_TYPE=Residential` — default; set empty to search all types in Advanced Search.

## Resume

Re-run **`Fetch-Hyderabad.bat`**. Progress:

- `lists/tg-pull-progress.json` — pages completed and `byRera` index  
- Each run solves **one new CAPTCHA** and fast-forwards through already-finished pages.

## When a page fails

The pull **stops** (no blind retries). It records:

- `lists/tg-pull-progress.json` → `pageFailures[]` with reason + diagnosis
- `lists/page-investigations/` → `page-NNNN-<reason>.json`, `.png`, `.html` for that screen

CAPTCHA retries only after **diagnosis** (`invalid`, validation text, or still loading) — not random image refresh.

## Limits (known)

- **One CAPTCHA per pull run** (each search submit).
- Resume re-submits search and skips pages — not a persistent server session.
- Full document download (wave 1/2) is **not implemented yet** in this kit.

## Discovery notes

- Search form: `#District`, `#PType`, `#Captcha`, `#btnSearch`, captcha image `#captchaImage`.
- Results container: `#gridview`.
- Maha helpers live under `../maharashtra/scripts/lib/` for reference; this kit uses `scripts/lib/tg-captcha-*.js` tailored to TG selectors.