# RERA city kits

One self-contained folder per city. Each folder can be zipped and shared on its own: `npm install` inside it and run. No dependency on the Veldence repo.

| Kit | Regulator | Status | Start here |
| --- | --- | --- | --- |
| [`maharashtra/`](maharashtra/README.md) | MahaRERA | Working — Mumbai + Pune | `Fetch-Mumbai.bat`, `Fetch-Pune.bat` |
| [`bengaluru/`](bengaluru/README.md) | K-RERA | Working — Urban + Rural | `rera-2026-fetch.bat`, `rera-2026-nightly.bat` |
| [`hyderabad/`](hyderabad/README.md) | TG-RERA | Listings + CAPTCHA (Hyd district) | `Probe-Hyderabad.bat`, `Fetch-Hyderabad.bat` |
| [`delhi-ncr/`](delhi-ncr/README.md) | Delhi RERA, HARERA, UP-RERA | UP + Gurugram listings & scope; HARERA wave 1 | `Fetch-Noida-Ghaziabad.bat`, `Fetch-Gurugram.bat` |

Requirements for every kit: Node 20+, Google Chrome, Windows (launchers are `.bat`; scripts themselves are plain Node).

## Shared contract

Every kit follows the same shape so outputs from different cities can be consumed the same way.

```
<city>/
  README.md            flow, flags, env vars, limits for this portal
  package.json         only the deps this city needs
  *.bat                double-click launchers (cd to their own folder)
  scripts/             entry scripts; scripts/lib/ for shared helpers
  lists/               config inputs (committed) + listings / progress (generated)
  projects-2026/<id>-<slug>/
    extract/           details.json, documents.md, raw api/html
    brochure/ floor-plans/ maps/ certificates/ legal/ escrow/
    financial/ litigation/ nocs/ promoter/ other/
```

Pipeline stages, in order:

1. **Listings** — scan the portal's public project list for the city's districts. Resumable via a progress file.
2. **Scope** — filter to the target year using the portal's own approval/registration date, never a date parsed from the RERA number or "last modified".
3. **Wave 1** — per project details (HTML / API JSON) into `extract/`.
4. **Wave 2** — every uploaded PDF, classified into the standard folders.
5. **Publish** (optional) — upload to storage.

Multi-region cities use a region env var and a sub-folder per region (see `MAHA_REGION` in `maharashtra/scripts/lib/maha-paths.js`).

## Adding another city

1. Copy `hyderabad/` as a starting point and rename.
2. Work through its discovery checklist against the portal.
3. Build stages 1 to 4 above, reusing helpers from the existing kits.
4. Fill in the README's Flow, Run, Resume and Limits sections, matching the existing kits.
5. Add a row to the table above.

## Source

`maharashtra/` and `bengaluru/` were extracted on 2026-11-20 from `apps/client-workspace/mumbai-pune-rera` and `apps/client-workspace/bangalore-rera` in the Veldence repo. Only the RERA download chain was copied (Kaveri EC, brochure, floor-plan and analysis tooling stayed behind). Fixes made in one copy are not synced to the other.
