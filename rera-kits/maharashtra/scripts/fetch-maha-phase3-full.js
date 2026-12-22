// Phase 3 full: maharera certificates (3a) + maharerait SPA/DMS docs (3b) for approved-2026.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { chromium } = require("playwright");
const { FILES, projectDir } = require("./lib/maha-paths");
const { loadFetchProgress, saveFetchProgress, countDone } = require("./lib/maha-fetch-progress");
const {
  saveCertificatesForProject,
  writeProjectDetailsJson,
  writePhase3Manifest,
} = require("./lib/maha-fetch-certs");
const { waitForPublicView } = require("./lib/maha-browser-session");
const { saveSpaDocumentsForProject } = require("./lib/maha-spa-documents");

const CERT_CONCURRENCY = Math.max(
  1,
  Number(
    process.argv.find((a) => a.startsWith("--concurrency="))?.split("=")[1] ||
      process.env.MAHA_FETCH_CONCURRENCY ||
      "4",
  ),
);
const DOC_DELAY_MS = Number(process.env.MAHA_FETCH_DOC_DELAY_MS || "80");
const SPA_NAV_EACH = process.argv.includes("--navigate-each");
const CERTS_ONLY = process.argv.includes("--certs-only");
const SPA_ONLY = process.argv.includes("--spa-only");

function arg(name) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1]?.trim();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function rebuildApproved2026() {
  const r = spawnSync(process.execPath, [path.join(__dirname, "build-maha-approved-2026.js")], {
    stdio: "pipe",
    encoding: "utf8",
  });
  if (r.status !== 0) {
    process.stderr.write(r.stderr || r.stdout || "build-maha-approved-2026 failed\n");
  }
}

function loadApprovedProjects() {
  if (!fs.existsSync(FILES.approved2026)) {
    throw new Error(`Missing ${FILES.approved2026} — run enrich first.`);
  }
  return JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || [];
}

function generalDetailsFor(viewId) {
  if (!fs.existsSync(FILES.enrichProgress)) return null;
  const e = JSON.parse(fs.readFileSync(FILES.enrichProgress, "utf8"));
  return e.byViewId?.[String(viewId)]?.generalDetails || null;
}

function enrichRowFromProgress(row) {
  if (!fs.existsSync(FILES.enrichProgress)) return row;
  const e = JSON.parse(fs.readFileSync(FILES.enrichProgress, "utf8")).byViewId?.[String(row.viewId)];
  if (!e) return row;
  return {
    ...row,
    dateOfRegistration: row.dateOfRegistration || e.dateOfRegistration,
    dateOfRegistrationDisplay: row.dateOfRegistrationDisplay || e.dateOfRegistrationDisplay,
    generalDetails: row.generalDetails || e.generalDetails || {},
  };
}

async function runCertificates(projects, progress) {
  const pending = projects.filter((row) => {
    const viewId = String(row.viewId || "");
    return viewId && !progress.certs.done[viewId];
  });
  if (!pending.length) {
    console.log("certificates: nothing pending");
    return 0;
  }

  console.log(`certificates: ${pending.length} pending (concurrency=${CERT_CONCURRENCY})`);
  let saved = 0;
  for (let i = 0; i < pending.length; i += CERT_CONCURRENCY) {
    const batch = pending.slice(i, i + CERT_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (row) => {
        const viewId = String(row.viewId);
        const full = enrichRowFromProgress(row);
        const { folder, documents } = await saveCertificatesForProject(full, { docDelayMs: DOC_DELAY_MS });
        writeProjectDetailsJson(full, folder, documents);
        progress.certs.done[viewId] = {
          at: new Date().toISOString(),
          folder: path.basename(folder),
          files: documents.length,
        };
        return documents.length;
      }),
    );
    saved += batch.length;
    saveFetchProgress(progress);
    process.stdout.write(
      `certificates ${Math.min(i + CERT_CONCURRENCY, pending.length)}/${pending.length} projects\n`,
    );
    void results;
  }
  return saved;
}

async function runSpa(projects, progress) {
  const pending = projects.filter((row) => {
    const viewId = String(row.viewId || "");
    return viewId && !progress.spa.done[viewId];
  });
  if (!pending.length) {
    console.log("spa-documents: nothing pending");
    return 0;
  }

  const limit = Number(arg("limit") || "0");
  const targets = limit ? pending.slice(0, limit) : pending;
  const captchaView = arg("captcha-view-id") || String(targets[0].viewId);

  console.log(
    `spa-documents: ${targets.length} pending (CAPTCHA once, navigate-each=${SPA_NAV_EACH})`,
  );

  const browser = await chromium.launch({ headless: false, channel: "chrome" });
  const page = await browser.newPage();
  await page.goto(`https://maharerait.maharashtra.gov.in/public/project/view/${captchaView}`, {
    waitUntil: "load",
    timeout: 120000,
  });

  process.stdout.write(
    "Solve CAPTCHA in Chrome. Waiting up to 10 minutes for Project Details…\n",
  );
  const ok = await waitForPublicView(page, 600_000);
  if (!ok) {
    await browser.close();
    throw new Error("CAPTCHA / public view timeout");
  }

  let completed = 0;
  for (const row of targets) {
    const viewId = String(row.viewId);
    const full = enrichRowFromProgress(row);
    process.stdout.write(`spa ${completed + 1}/${targets.length} viewId=${viewId} ${full.project}\n`);

    if (SPA_NAV_EACH && viewId !== captchaView) {
      await page.goto(`https://maharerait.maharashtra.gov.in/public/project/view/${viewId}`, {
        waitUntil: "load",
        timeout: 120000,
      });
      await waitForPublicView(page, 120_000);
    }

    const folder = projectDir(full, viewId);
    const manifest = await saveSpaDocumentsForProject(page, full, {
      projectDir: folder,
      generalDetails: generalDetailsFor(viewId) || full.generalDetails,
    });

    const extractDir = path.join(folder, "extract");
    fs.mkdirSync(extractDir, { recursive: true });
    let certDocs = [];
    const detailsPath = path.join(extractDir, "details.json");
    if (fs.existsSync(detailsPath)) {
      try {
        certDocs = JSON.parse(fs.readFileSync(detailsPath, "utf8")).documents || [];
      } catch {
        certDocs = [];
      }
    } else {
      const certResult = await saveCertificatesForProject(full, { docDelayMs: DOC_DELAY_MS });
      certDocs = certResult.documents;
    }
    writeProjectDetailsJson(full, folder, certDocs);
    writePhase3Manifest(folder, full, certDocs, manifest.saved || []);

    progress.spa.done[viewId] = {
      at: new Date().toISOString(),
      folder: path.basename(folder),
      files: (manifest.saved || []).length,
    };
    saveFetchProgress(progress);
    completed += 1;
    await sleep(40);
  }

  await browser.close();
  console.log("spa-documents complete:", completed);
  return completed;
}

async function main() {
  rebuildApproved2026();
  let projects = loadApprovedProjects();
  const onlyRera = arg("rera");
  const onlyView = arg("view-id");
  if (onlyRera) projects = projects.filter((p) => p.rera === onlyRera);
  if (onlyView) projects = projects.filter((p) => String(p.viewId) === String(onlyView));

  const progress = loadFetchProgress();
  const viewIds = projects.map((p) => String(p.viewId));

  console.log("approved-2026:", projects.length);
  console.log(
    "progress — certificates:",
    countDone(progress.certs.done, viewIds),
    "/",
    projects.length,
    "| spa:",
    countDone(progress.spa.done, viewIds),
    "/",
    projects.length,
  );

  if (!SPA_ONLY) {
    console.log("\n=== Phase 3a: maharera certificates ===\n");
    await runCertificates(projects, progress);
  }

  if (!CERTS_ONLY) {
    console.log("\n=== Phase 3b: maharerait SPA / DMS documents ===\n");
    await runSpa(projects, progress);
  }

  saveFetchProgress(progress);
  console.log("\nPhase 3 full finished.");
  console.log("Progress:", FILES.fetchProgress);
  console.log("Projects:  projects/<viewId>-*/certificates/ + spa-documents/ + extract/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
