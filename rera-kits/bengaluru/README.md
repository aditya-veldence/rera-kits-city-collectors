# Bengaluru RERA kit (K-RERA)

Pulls Bengaluru Urban + Bengaluru Rural projects from [K-RERA viewAllProjects](https://rera.karnataka.gov.in/viewAllProjects), decides which projects are in scope, then downloads each project's full details page and every uploaded PDF.

## Setup

1. Node 20+ and **Google Chrome** (Playwright drives the K-RERA listing pull).
2. `npm install`
3. Only for publishing to Vercel Blob: copy `.env.example` to `.env.local` and set `RERA_DOCS_READ_WRITE_TOKEN`.

## Flow

```
Step 1  Listings      pull-k-rera-upcoming.js           Playwright, no CAPTCHA
        -> lists/bengaluru-urban-approved.json, bengaluru-rural-approved.json
        -> lists/upcoming.json (+ .csv)                 merge-lists.js
        (incremental: sync-k-rera-new-filings.js --since=YYYY-MM-DD runs pull + merge + buckets)

Step 2  Scope         build-rera-2026-scope.js          reads lists/RERA-PHASE-LIST.md (grades A/B/C)
        -> lists/rera-2026-targets.json

Step 3  Documents     fetch-details.js                  plain HTTP, resumable
          WAVE=1  projectDetails HTML -> projects-2026/<id>-<slug>/extract/details.json, documents.md
          WAVE=2  every PDF           -> projects-2026/<id>-<slug>/<folder>/

Step 4  Publish       (nightly only, optional)          select-portable-documents.js -> upload-portable-documents.js
                                                         -> copy-rera-2026-blob-prefix.js -> build-rera-2026-delivery-manifest.js
                                                         -> upload-rera-2026-handoff.js
```

Document folders per project: `brochure`, `floor-plans`, `maps`, `certificates`, `legal`, `escrow`, `financial`, `litigation`, `nocs`, `promoter`, `other`, plus `extract/`.

## Scope rule (current 2026 archive)

Uses the K-RERA listing `approvedOn` date only. Do **not** infer approval from the `PR/DDMMYY/` segment of the RERA number.

| Bucket | Rule |
| --- | --- |
| `abc-2026-pre-cutoff` | Phase-list grade A/B/C and `2026-01-01` <= `approvedOn` < `2026-08-20` |
| `approved-post-cutoff` | Any listing with `approvedOn` >= `2026-08-20` |

The cutoff is `CUTOFF_ISO` in `scripts/build-rera-2026-scope.js`. `lists/RERA-PHASE-LIST.md` is the curated grade list the scope depends on; keep it up to date.

## Run

From this folder:

| Task | Windows | Terminal |
| --- | --- | --- |
| Pull listings | `refresh-upcoming-from-rera.bat` | `npm run pull` |
| Scope + wave 1 + wave 2 | `rera-2026-fetch.bat` | see below |
| Wave 1 only (phase list) | `rera-wave1.bat` | `set WAVE=1&& node scripts\fetch-details.js` |
| Wave 2 only (phase list) | `rera-wave2-remaining.bat` | `set WAVE=2&& node scripts\fetch-details.js` |
| Everything, incremental | `rera-2026-nightly.bat` | `npm run nightly` |
| Nightly without Blob upload | | `npm run nightly:local` |
| Plan only, no fetch | | `npm run nightly:plan` |

Nightly flags: `--skip-pull` (reuse `lists/upcoming.json`), `--skip-publish`, `--skip-refresh` (new approvals only), `--dry-run`.

`fetch-details.js` is driven by environment variables:

| Variable | Default | Effect |
| --- | --- | --- |
| `WAVE` | `1` | `1` = details HTML, `2` = PDFs |
| `RERA_PROJECTS_DIR` | `projects` | Output folder (`projects-2026` for the 2026 archive) |
| `RERA_TARGET_LIST` | phase list | Target list JSON (`lists/rera-2026-targets.json`) |
| `RERA_FETCH_PROGRESS` | `lists/phase-list-full-fetch-progress.json` | Resume file |
| `RERA_ONLY_PROJECT_IDS` | | Comma-separated K-RERA ids |
| `RERA_REFRESH` | | `1` = re-scrape HTML, download only PDFs not on disk |
| `GRADE` | | Restrict to phase-list grade |
| `PROJECT_CONCURRENCY`, `DOWNLOAD_CONCURRENCY` | wave 1: 1/1, wave 2: 3/8 | Parallelism |
| `PROJECT_TIMEOUT_MS`, `FETCH_TIMEOUT_MS` | | Timeouts |

## Schedule (optional)

Windows Task Scheduler: daily 12:00 AM (UTC+05:30), program `cmd.exe`, arguments `/c "<this folder>\rera-2026-nightly.bat"`, start in this folder. The machine must stay on. Run log: `lists/rera-2026-nightly-runs.jsonl`.

## Resume

Re-run the same command. Progress lives in `lists/rera-2026-fetch-progress.json` (2026 archive) or `lists/phase-list-full-fetch-progress.json` (phase list), with an index in `lists/details-index.jsonl`.
