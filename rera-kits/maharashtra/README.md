# Maharashtra RERA kit (Mumbai + Pune)

Downloads registered projects from [MahaRERA project search](https://maharera.maharashtra.gov.in/projects-search-result) and the [maharerait public view](https://maharerait.maharashtra.gov.in/), then archives every uploaded document for projects whose **Date of Registration** falls in the target year (default 2026).

| Region | Districts | `MAHA_REGION` | Data root |
| --- | --- | --- | --- |
| Mumbai | Mumbai City, Mumbai Suburban | `mumbai` (default) | `./` |
| Pune | Pune | `pune` | `./pune/` |

Districts are defined in `scripts/lib/maha-districts.js`. Adding Thane, Nagpur, etc. is a new entry there plus a new `MAHA_REGION` value.

## Setup

1. Node 20+ and **Google Chrome** installed (Playwright drives the installed Chrome via `channel: "chrome"`).
2. `npm install`
3. Optional: [Tesseract OCR](https://github.com/UB-Mannheim/tesseract/wiki) at `C:\Program Files\Tesseract-OCR\tesseract.exe` (or set `TESSERACT_PATH`) so the CAPTCHA can be pre-filled. Without it you type the CAPTCHA yourself.

## Flow

```
Phase 1  Listings        pull-maha-rera-listings.js     HTTP only, no CAPTCHA
         -> lists/maha-listings.json

Phase 2  Enrich           enrich-maha-registration.js    Chrome opens, solve CAPTCHA once,
         -> lists/maha-enrich-progress.json              then parallel API calls with the session
         -> lists/approved-2026.json  (build-maha-approved-2026.js, runs automatically)

Phase 3  Documents        fetch-maha-details.js          recommended full capture
           wave 1  portal APIs + page scrape  -> projects-2026/<viewId>-<slug>/extract/
           wave 2  every PDF (maharera + DMS) -> projects-2026/<viewId>-<slug>/<folder>/
         (legacy: fetch-maha-approved-docs.js = certificates only,
                  fetch-maha-phase3-full.js   = certificates + flat spa-documents/)
```

`run-maha-pipeline.js` chains Phases 1 to 3 (with the legacy certificate fetch). Use `fetch-maha-details.js` afterwards for the full archive.

Document folders per project: `brochure`, `floor-plans`, `maps`, `certificates`, `legal`, `escrow`, `financial`, `litigation`, `nocs`, `promoter`, `other`, plus `extract/` (`details.json`, `documents.md`, raw `api/*.json`).

## Run

Double-click, or run from this folder:

| Task | Windows | Terminal |
| --- | --- | --- |
| Mumbai phases 1-3 | `Fetch-Mumbai.bat` | `npm run mumbai` |
| Mumbai full document capture | `Fetch-Details-Mumbai.bat` | `npm run mumbai:details` |
| Pune phases 1-3 | `Fetch-Pune.bat` | `npm run pune` |
| Pune full document capture | `Fetch-Details-Pune.bat` | `npm run pune:details` |

Useful flags:

- `run-maha-pipeline.js`: `--fresh-listings`, `--skip-pull`, `--pull-only`, `--enrich-only`, `--skip-enrich`, `--skip-fetch`, `--spa-docs`
- `enrich-maha-registration.js`: `--limit=20` (test on a few rows), `--concurrency=16`
- `fetch-maha-details.js`: `--pilot` (4 sample projects from `lists/maha-details-pilot-projects.json`), `--wave=1` / `--wave=2`, `--view-id=<id>` or `--rera=<number>` (one project), `--scope=all-listings`, `--pass=N`, `--retry-wave2`, `--api-only`, `--no-html`
- Single project: `node scripts/fetch-maha-public-details.js --view-id=4656`

## Resume

Every phase is resumable. Re-run the same command and it continues from:

- Listings: `lists/maha-pull-progress.json`
- Enrich: `lists/maha-enrich-progress.json`
- Full capture: `lists/maha-details-fetch-progress.json` (`wave1Done`, `wave2Done`) and `lists/maha-details-index.jsonl`

For Pune, the same files live under `pune/lists/`.

## Config files (shipped in `lists/`)

| File | Purpose |
| --- | --- |
| `maha-project-filter.json` | Project types to exclude (Commercial, Plotted) |
| `maha-skip-documents.json` | Document kinds never downloaded |
| `maha-download-passes.json` | Download order for `--pass=N` (most important kinds first) |
| `maha-public-api-catalog.json` | Known maharerait public endpoints (also in `pune/lists/`) |
| `maha-upload-sections-catalog.json` | Uploaded-document sections on the public view (also in `pune/lists/`) |
| `maha-details-pilot-projects.json` | Sample projects for `--pilot` |

## Tuning (environment variables)

| Variable | Default | Effect |
| --- | --- | --- |
| `MAHA_REGION` | `mumbai` | Region / data root |
| `MAHA_APPROVAL_YEAR` | `2026` | Registration year in scope |
| `MAHA_CONCURRENCY`, `MAHA_DELAY_MS` | | Listing scan parallelism and delay |
| `MAHA_ENRICH_CONCURRENCY`, `MAHA_ENRICH_DELAY_MS` | `12` | Enrich parallelism |
| `MAHA_ENRICH_WRITE_JSON` | `2026` | Write `public-view-general.json` for `2026`, `all`, or `off` |
| `MAHA_FETCH_DOC_DELAY_MS` | `60` | Gap between PDF downloads |
| `MAHA_MAX_RPS`, `MAHA_RATE_TRIP`, `MAHA_RATE_COOLDOWN_MS` | | Rate guard (log: `lists/maha-rate-guard-log.jsonl`) |
| `TESSERACT_PATH` | auto | Tesseract binary for CAPTCHA pre-fill |

## Limits

- Date of Registration is only on the maharerait public view, which needs one CAPTCHA per run (and one per wave in full capture).
- Page-load mode navigates a single shared tab, so full capture runs one project at a time unless `--api-only`.
- Do not infer the registration year from search-card "Last Modified"; it is not the registration date.
