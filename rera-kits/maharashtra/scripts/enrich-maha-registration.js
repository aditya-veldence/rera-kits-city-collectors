// Phase 2: One CAPTCHA → batch getProjectGeneralDetailsByProjectId → Date of Registration per project.
const fs = require("fs");
const path = require("path");
const { pickRegistrationDate, ddMmYyyyToIso, postJsonWithCookie } = require("./lib/maha-public-api");
const { launchPortalBrowser, waitForPublicView, apiPost, flattenScalars, cookieHeaderFromPage } = require("./lib/maha-browser-session");
const { registeredInYear } = require("./lib/maha-search-parse");
const { FILES, projectDir } = require("./lib/maha-paths");

const DELAY_MS = Number(process.env.MAHA_ENRICH_DELAY_MS || "40");
const CONCURRENCY = Math.max(
  1,
  Number(
    process.argv.find((a) => a.startsWith("--concurrency="))?.split("=")[1] ||
      process.env.MAHA_ENRICH_CONCURRENCY ||
      "12",
  ),
);
const SAVE_EVERY = Number(process.env.MAHA_ENRICH_SAVE_EVERY || "40");
const WRITE_JSON = process.env.MAHA_ENRICH_WRITE_JSON || "2026"; // off | 2026 | all
const CAPTCHA_VIEW_ID = process.env.MAHA_CAPTCHA_VIEW_ID || "";
const APPROVAL_YEAR = Number(process.env.MAHA_APPROVAL_YEAR || "2026");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function arg(name) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1]?.trim();
}

function loadListings() {
  if (!fs.existsSync(FILES.listings)) {
    throw new Error(`Missing ${FILES.listings} — run pull-maha-rera-listings.js first.`);
  }
  return JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
}

function loadEnrichProgress() {
  if (!fs.existsSync(FILES.enrichProgress)) {
    return { byViewId: {}, captchaDone: false };
  }
  return JSON.parse(fs.readFileSync(FILES.enrichProgress, "utf8"));
}

function saveEnrichProgress(progress) {
  fs.mkdirSync(path.dirname(FILES.enrichProgress), { recursive: true });
  fs.writeFileSync(FILES.enrichProgress, JSON.stringify(progress, null, 2));
}

function rowFromGeneral(listing, viewId, general) {
  if (general.status !== 200) {
    throw new Error(`API ${general.status}`);
  }
  const reg = pickRegistrationDate(general.json);
  const root = general.json?.responseObject || general.json?.data || general.json;
  const flat = flattenScalars(root);
  const iso =
    reg.iso ||
    (flat.reraRegistrationDate && String(flat.reraRegistrationDate).includes("/")
      ? ddMmYyyyToIso(flat.reraRegistrationDate)
      : String(flat.reraRegistrationDate || "").slice(0, 10));
  const display = reg.raw || flat.reraRegistrationDate || "";

  return {
    viewId: String(viewId),
    rera: listing.rera || flat.projectRegistartionNo || flat.projectRegistrationNo || "",
    dateOfRegistration: iso,
    dateOfRegistrationDisplay: display,
    generalDetails: flat,
    enrichedAt: new Date().toISOString(),
    apiStatus: general.status,
    _generalJson: general.json,
  };
}

function maybeWriteGeneralFile(listing, viewId, row) {
  if (WRITE_JSON === "off" || !row._generalJson) return;
  if (WRITE_JSON === "2026" && !registeredInYear(row.dateOfRegistration, APPROVAL_YEAR)) return;

  const folder = projectDir(listing, viewId);
  const extractDir = path.join(folder, "extract");
  fs.mkdirSync(extractDir, { recursive: true });
  fs.writeFileSync(
    path.join(extractDir, "public-view-general.json"),
    JSON.stringify(row._generalJson, null, 2),
  );
}

function stripInternal(row) {
  const { _generalJson, ...rest } = row;
  return rest;
}

async function fetchGeneral(cookieHeader, page, viewId) {
  const body = { projectId: Number(viewId) };
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      try {
        const general = await postJsonWithCookie(
          "getProjectGeneralDetailsByProjectId",
          body,
          cookieHeader,
        );
        if (general.status === 200 && general.json && !general.json.raw) {
          return general;
        }
      } catch (cookieErr) {
        // Node TLS/CA issues must not skip the in-page API path.
        lastErr = cookieErr;
      }
      const general = await apiPost(page, "getProjectGeneralDetailsByProjectId", body);
      if (general.status === 200 && general.json && !general.json.raw) {
        return general;
      }
      lastErr = new Error(`API ${general?.status || "?"}`);
    } catch (err) {
      lastErr = err;
      await sleep(150 * (attempt + 1));
    }
  }
  throw lastErr || new Error("getProjectGeneralDetailsByProjectId failed");
}

async function enrichBatch(cookieHeader, page, listings, progress) {
  const results = await Promise.all(
    listings.map(async (listing) => {
      const viewId = String(listing.viewId);
      try {
        const general = await fetchGeneral(cookieHeader, page, viewId);
        const row = rowFromGeneral(listing, viewId, general);
        maybeWriteGeneralFile(listing, viewId, row);
        return { viewId, ok: true, row: stripInternal(row) };
      } catch (err) {
        return {
          viewId,
          ok: false,
          row: {
            viewId,
            rera: listing.rera,
            error: err.message,
            at: new Date().toISOString(),
          },
        };
      }
    }),
  );
  for (const r of results) {
    progress.byViewId[r.viewId] = r.row;
  }
  return results.filter((r) => r.ok).length;
}

async function main() {
  const limit = Number(arg("limit") || "0");
  const onlyRera = arg("rera");
  let listings = loadListings();
  if (onlyRera) listings = listings.filter((p) => p.rera === onlyRera);
  // viewIds are assigned in sequence, so older projects can be skipped without an API call.
  const minViewId = Number(arg("min-view-id") || "0");
  if (minViewId) listings = listings.filter((p) => Number(p.viewId) >= minViewId);
  if (limit) listings = listings.slice(0, limit);

  const progress = loadEnrichProgress();
  const pending = listings.filter((p) => {
    const id = String(p.viewId || "");
    return id && !progress.byViewId[id]?.dateOfRegistration;
  });

  if (!pending.length) {
    console.log("nothing to enrich");
    require("child_process").spawnSync(process.execPath, [path.join(__dirname, "build-maha-approved-2026.js")], {
      stdio: "inherit",
    });
    return;
  }

  const captchaId = CAPTCHA_VIEW_ID || String(pending[0].viewId);
  const { browser, page } = await launchPortalBrowser();
  await page.goto(`https://maharerait.maharashtra.gov.in/public/project/view/${captchaId}`, {
    waitUntil: "load",
    timeout: 120000,
  });

  process.stdout.write(
    "Solve CAPTCHA in Chrome (once per run). Waiting up to 10 minutes for Project Details…\n",
  );
  const ok = await waitForPublicView(page, 600_000);
  if (!ok) {
    await browser.close();
    throw new Error("CAPTCHA / public view timeout");
  }

  progress.captchaDone = true;
  saveEnrichProgress(progress);

  const cookieHeader = await cookieHeaderFromPage(page);
  console.log(
    `session ready — enriching ${pending.length} projects (concurrency=${CONCURRENCY}, delay=${DELAY_MS}ms, write-json=${WRITE_JSON})`,
  );

  let done = 0;
  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    const batch = pending.slice(i, i + CONCURRENCY);
    done += await enrichBatch(cookieHeader, page, batch, progress);
    if ((i + CONCURRENCY) % SAVE_EVERY < CONCURRENCY || i + CONCURRENCY >= pending.length) {
      saveEnrichProgress(progress);
    }
    process.stdout.write(
      `enriched ${Math.min(i + CONCURRENCY, pending.length)}/${pending.length} (ok cumulative ~${done})\n`,
    );
    if (i + CONCURRENCY < pending.length) {
      await sleep(DELAY_MS);
    }
  }

  await browser.close();
  console.log("enriched", done, "of", pending.length);
  require("child_process").spawnSync(process.execPath, [path.join(__dirname, "build-maha-approved-2026.js")], {
    stdio: "inherit",
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
