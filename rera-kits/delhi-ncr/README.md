# Delhi NCR RERA kit — Noida, Ghaziabad, Gurugram, Delhi

Three regulators; one kit. Same folder layout as Hyderabad / Maharashtra / Bengaluru kits, with **all large outputs on D:** by default.

| Region | Cities | Portal | Listing pull | 2026 scope | Details + PDFs |
| --- | --- | --- | --- | --- | --- |
| `up` | Noida, Greater Noida, Ghaziabad | [UP-RERA](https://www.up-rera.in/) | **Built** (HTTP) | **Built** | Wave 1 **Built**; wave 2 blocked by dead `rera.mp.gov.in` links on portal |
| `haryana` | Gurugram | [HARERA](https://haryanarera.gov.in/) | **Built** (HTTP) | **Built** | Wave 1 + PDFs **Built** |
| `delhi` | Delhi | [Delhi RERA](https://rera.delhi.gov.in/) | Probe only | — | Blocked until portal URL works |

## Data on D: drive

```text
D:\rera-data\delhi-ncr\
  up\lists\              up-listings.json, approved-2026.json
  up\projects-2026\      (after UP detail fetch)
  haryana\lists\         haryana-listings.json, approved-2026.json
  haryana\projects-2026\ <projectId>-<slug>\extract\
  delhi\lists\             probe output
D:\rera-data\tmp\        TEMP/TMP for long runs
```

Override: `set NCR_DATA_ROOT=E:\my-ncr` before running. Scripts stay in this kit folder.

## Quick start (today)

1. Node 20+, Chrome (for upcoming UP detail step).
2. `npm install` in `rera-kits\delhi-ncr`.
3. Double-click **`Probe-NCR.bat`** — sample counts under `D:\rera-data\delhi-ncr\*\lists\*probe*`.
4. **`Fetch-Noida-Ghaziabad.bat`** — listings + `approved-2026.json` for residential **registered in 2026** (Ghaziabad + Gautam Buddha nagar).
5. **`Fetch-Gurugram.bat`** — listings + scope + wave-1 detail HTML for 2026 Gurugram (pilot: `Fetch-Gurugram.bat --pilot=5`).

Terminal:

```bat
cd rera-kits\delhi-ncr
call scripts\set-data-env.bat
npm run probe:up
npm run pull:up && npm run scope:up
npm run pull:haryana && npm run scope:haryana
npm run haryana:wave1 -- --pilot=3
```

## Pipeline (same stages as other kits)

```
Phase 1  pull-*-listings.js     → <region>/lists/*-listings.json
Phase 2  build-approved-2026.js → <region>/lists/approved-2026.json
Phase 3a fetch-haryana-details.js (wave 1) → projects-2026/.../extract/
Phase 3b PDF classification    → brochure/, legal/, … (HARERA + UP — planned)
```

### What we pull vs what we scope out

| Layer | UP-RERA (Noida + Ghaziabad) | HARERA Gurugram |
| --- | ---: | ---: |
| **Entire public district list** | **1,665** | **1,058** |
| **Registration year = 2026** (from RERA#/cert) | **82** | **70** |
| **Residential-only 2026** (default archive) | **48** | **69** |

**Not in this kit:** Delhi RERA, Faridabad / rest of Haryana (other HARERA benches).

**Why 1,665 / 1,058 is not “missing data” — we intentionally narrow to 2026 launches:**

1. **Year gate** — Only rows whose UP suffix is `/MM/2026` or HARERA cert/ID shows **2026**.  
   - UP: **1,415** projects have **no** `/MM/YYYY` on the listing → year unknown without opening each detail page.  
   - Gurugram: **419** rows have an empty certificate cell (often lapsed / superseded rows in the same table).
2. **Residential gate (default)** — UP **34** commercial + **3** mixed **2026** reg numbers are dropped unless you use `--profile=all-2026`.  
   - Gurugram: **1** project dropped as commercial-by-name (`M3M CAPITAL FINANCIAL CENTRE`); type is not on the list page.
3. **“Everything on the portal”** — use `--profile=all-listed` to archive all **1,665 + 1,058** (days of Playwright/PDF).  
   - Or `--profile=all-2026` for all **82 + 70** new registrations regardless of type.

Run `node scripts/audit-scope.js` → `D:\rera-data\delhi-ncr\lists\scope-audit.json`.

### 2026 scope rules

| Portal | “New launch” signal | Residential filter |
| --- | --- | --- |
| UP-RERA | `UPRERAPRJ…/MM/YYYY` suffix → **YYYY = 2026** | `ProjectType` = Residential (listing column) |
| HARERA | `GGM/…/2026/…` **or** `RERA-GRG-*-2026` when cert is blank | Name heuristics until detail enrich; refine after wave 1 |

Do **not** use “last modified” or ad-hoc dates — same rule as TG-RERA / MahaRERA kits.

### Scope profiles

```bat
node scripts\build-approved-2026.js --region=up --profile=residential-2026
node scripts\build-approved-2026.js --region=up --profile=all-2026
node scripts\build-approved-2026.js --region=up --profile=all-listed

set NCR_TARGET_LIST=approved-2026-all-types.json
node scripts\fetch-haryana-details.js --wave=2
```

## UP-RERA details (next implementation)

District list pages use `javascript:__doPostBack` for **View Detail**. Wave 1 needs Playwright (pattern: Maharashtra CAPTCHA session helpers). District keys in `lists/up-districts.json` — portal spelling **Gautam Buddha nagar** is required.

## Delhi

Run `node scripts/probe-delhi.js`. If your network reaches `rera.delhi.gov.in`, capture the “List of Registered Projects” URL and we can add `pull-delhi-listings.js`. Delhi’s registered list is small vs Gurugram/Noida.

## Reuse from other kits

- Folder layout + resume progress files: `../README.md` (kits root)
- Playwright + CAPTCHA: `../maharashtra/scripts/lib/maha-browser-session.js`
- Two-wave fetch pattern: `../hyderabad/scripts/fetch-tg-details.js`