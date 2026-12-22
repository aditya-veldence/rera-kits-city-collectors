# K-RERA watches (live portal only)

## Prestige Indavara (Chikkamagaluru)

Checks [K-RERA viewAllProjects](https://rera.karnataka.gov.in/viewAllProjects) across **Applied**, **Under process**, **Under query**, and **Approved** — not the Bengaluru RERA kit database.

```bash
cd rera-kits/bengaluru
npm run watch:prestige-indavara
```

- State: `rera-kits/watch/state/prestige-indavara-krera.json`
- Personal copy: your Cursor user store `prestige-indavara-krera-watch.md`
- Exit code `2` = newly appeared since last run (useful for schedulers)

### Schedule on Windows (weekly)

Task Scheduler → weekly trigger → action:

`node C:\Users\HP-348G7\Desktop\Cursor\veldence-website-related\rera-kits\watch\prestige-indavara-krera-watch.cjs`

Working directory: `rera-kits\bengaluru` (so Playwright resolves).

### In Cursor chat

Say: **run Prestige Indavara K-RERA watch** or use `/loop 7d run npm run watch:prestige-indavara in rera-kits/bengaluru and report if exit code 2`.