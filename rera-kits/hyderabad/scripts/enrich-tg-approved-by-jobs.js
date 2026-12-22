// Greater Hyderabad: enrich Approved Date per district+type job — grid tab stays on results; details in new tabs.
const fs = require("fs");
const path = require("path");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");
const { launchPortalBrowser, prepareSearchForm, submitSearchWithCaptcha, maximizeWindow } = require("./lib/tg-browser-session");
const { goNextPageInvestigated, waitForGridReady } = require("./lib/tg-page-investigate");
const { parsePrintPreviewHtml } = require("./lib/parse-tg-print-preview");
const { parseDdMmYyyyToIso, registeredInYear, extractGridRows } = require("./lib/tg-search-parse");
const { isProjectAllowed } = require("./lib/tg-project-filter");
const { findViewUrlOnGrid, fetchPrintPreviewHtml, openViaDetailTab } = require("./lib/tg-grid-detail-fetch");
const { absoluteDetailUrl } = require("./lib/tg-print-preview-open");

const YEAR = Number(process.env.TG_APPROVAL_YEAR || "2026");
const PROGRESS = path.join(path.dirname(FILES.listings), "tg-enrich-progress.json");
const DELAY_MS = Number(process.env.TG_ENRICH_DELAY_MS || "35");
const RETRY_ERRORS = process.env.TG_ENRICH_RETRY_ERRORS !== "0";
const JOB_FILTER = process.env.TG_ENRICH_JOB || "";

function listingKey(row) {
  return row.detailUrl ? `url:${row.detailUrl}` : `id:${row.tgId}:${row.project}`;
}

function pickApproval(fields) {
  const approved = fields["Approved Date"];
  if (approved) return { raw: approved, field: "Approved Date" };
  return { raw: "", field: "" };
}

function loadProgress() {
  if (!fs.existsSync(PROGRESS)) return { byKey: {} };
  return JSON.parse(fs.readFileSync(PROGRESS, "utf8"));
}

function saveProgress(p) {
  fs.mkdirSync(path.dirname(PROGRESS), { recursive: true });
  const tmp = `${PROGRESS}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(p, null, 2));
  try {
    if (fs.existsSync(PROGRESS)) fs.unlinkSync(PROGRESS);
  } catch {
    /* ignore */
  }
  fs.renameSync(tmp, PROGRESS);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function writeApproved2026(listings, byKey) {
  const inScope = [];
  let droppedType = 0;
  for (const listing of listings) {
    const row = byKey[listingKey(listing)];
    if (!row?.approvedOn || row.error) continue;
    if (!registeredInYear(row.approvedOn, YEAR)) continue;
    if (!isProjectAllowed({ ...listing, ...row })) {
      droppedType += 1;
      continue;
    }
    inScope.push({ ...listing, ...row, dateOfRegistration: row.approvedOn });
  }
  inScope.sort((a, b) => String(a.approvedOn).localeCompare(String(b.approvedOn)));
  const byDistrict = {};
  for (const r of inScope) {
    const d = r.searchDistrict || r.districtLabel || "Unknown";
    byDistrict[d] = (byDistrict[d] || 0) + 1;
  }
  fs.writeFileSync(
    FILES.approved2026,
    JSON.stringify(
      {
        builtAt: new Date().toISOString(),
        registrationYear: YEAR,
        scope: "greater-hyderabad",
        filterField: "Approved Date (PrintPreview, grid View + detail tab)",
        listingsTotal: listings.length,
        droppedByType: droppedType,
        total: inScope.length,
        byDistrict,
        projects: inScope,
      },
      null,
      2,
    ),
  );
  return { total: inScope.length, byDistrict };
}

async function skipToPage(page, target, fromPage = 1) {
  let pageNum = Math.max(1, fromPage);
  while (pageNum < target) {
    const nav = await goNextPageInvestigated(page, pageNum);
    if (!nav.ok) return pageNum;
    pageNum += 1;
  }
  return pageNum;
}

async function processJob(context, jobListings, byKey, allListings) {
  const sample = jobListings[0];
  const district = sample._enrichDistrict || sample.searchDistrict || sample.districtLabel;
  const projectType = sample._enrichType || sample.searchProjectType || sample.projectType || "Residential";
  process.stdout.write(`\n=== ${district} | ${projectType} | ${jobListings.length} listings ===\n`);

  const gridPage = await context.newPage();
  await maximizeWindow(gridPage);
  await prepareSearchForm(gridPage, { districtLabel: district, projectType });
  try {
    await submitSearchWithCaptcha(gridPage);
  } catch (err) {
    const ready = await waitForGridReady(gridPage, { pageNum: 1, maxMs: 8000 });
    if (!ready.diag?.dataRowCount) {
      process.stdout.write(`  skip job (no grid): ${err.message.slice(0, 100)}\n`);
      await gridPage.close();
      return;
    }
  }
  await waitForGridReady(gridPage, { pageNum: 1, maxMs: 90_000 });

  const byPage = new Map();
  for (const row of jobListings) {
    const p = Number(row.listingPage || 1);
    if (!byPage.has(p)) byPage.set(p, []);
    byPage.get(p).push(row);
  }
  const pages = [...byPage.keys()].sort((a, b) => a - b);
  let onPage = 1;
  let done = 0;
  let pageErrors = 0;

  for (const targetPage of pages) {
    onPage = await skipToPage(gridPage, targetPage, onPage);
    if (onPage < targetPage) {
      process.stdout.write(`  could not reach page ${targetPage} (stopped at ${onPage})\n`);
      pageErrors += 1;
      continue;
    }

    const grid = await extractGridRows(gridPage);
    const listingsOnPage = byPage.get(targetPage);

    let warmedGoto = false;
    for (const listing of listingsOnPage) {
      const key = listingKey(listing);
      const prior = byKey[key];
      if (prior?.approvedOn && !prior.error) continue;
      if (prior?.error && !RETRY_ERRORS) continue;

      await sleep(DELAY_MS);
      const viewUrl = findViewUrlOnGrid(grid, listing) || listing.detailUrl;
      try {
        const onGrid = !!findViewUrlOnGrid(grid, listing);
        let html = null;
        if (onGrid) {
          html = await fetchPrintPreviewHtml(context, gridPage, viewUrl);
          warmedGoto = true;
        } else if (warmedGoto && viewUrl) {
          html = await openViaDetailTab(context, gridPage, absoluteDetailUrl(viewUrl));
        } else if (viewUrl) {
          html = await fetchPrintPreviewHtml(context, gridPage, viewUrl);
          if (html) warmedGoto = true;
        }
        if (!html) {
          byKey[key] = {
            tgId: listing.tgId,
            project: listing.project,
            detailUrl: listing.detailUrl,
            error: viewUrl ? "print_preview_empty" : "view_link_missing",
          };
          continue;
        }
        const parsed = parsePrintPreviewHtml(html, { detailUrl: listing.detailUrl });
        const pick = pickApproval(parsed.fields);
        const iso = parseDdMmYyyyToIso(pick.raw);
        byKey[key] = {
          tgId: listing.tgId,
          rera: parsed.rera || listing.rera,
          project: listing.project,
          promoter: listing.promoter,
          districtLabel: district,
          searchDistrict: district,
          searchProjectType: projectType,
          detailUrl: listing.detailUrl,
          approvalField: pick.field,
          approvedOnDisplay: pick.raw,
          approvedOn: iso,
          projectType: parsed.fields["Project Type"] || listing.projectType,
          projectStatus: parsed.fields["Project Status"] || "",
          projectId: parsed.projectId,
          enrichedAt: new Date().toISOString(),
        };
        done += 1;
        if (iso && registeredInYear(iso, YEAR)) {
          process.stdout.write(`  ** 2026 ** ${district} tg=${listing.tgId} ${pick.raw} ${String(listing.project).slice(0, 40)}\n`);
        }
      } catch (err) {
        byKey[key] = { tgId: listing.tgId, project: listing.project, detailUrl: listing.detailUrl, error: err.message };
      }

      if (done % 15 === 0) {
        saveProgress({ byKey });
        const snap = writeApproved2026(allListings, byKey);
        process.stdout.write(`  progress enrich=${done} approved-2026=${snap.total} ${JSON.stringify(snap.byDistrict)}\n`);
      }
    }
    saveProgress({ byKey });
  }

  const snap = writeApproved2026(allListings, byKey);
  process.stdout.write(
    `  job done parsed=${done} pageErrors=${pageErrors} approved-2026: ${snap.total} → ${JSON.stringify(snap.byDistrict)}\n`,
  );
  await gridPage.close();
}

async function main() {
  ensureDataDirs();
  const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  const progress = loadProgress();
  const byKey = progress.byKey || {};
  if (RETRY_ERRORS) {
    for (const [k, v] of Object.entries({ ...byKey })) {
      if (v?.error && !v?.approvedOn) delete byKey[k];
    }
  }

  const jobs = new Map();
  for (const row of listings) {
    if (!row.detailUrl) continue;
    row._enrichDistrict = row.searchDistrict || row.districtLabel || "Hyderabad";
    row._enrichType =
      [row.searchProjectType, row.projectType].find((t) => t && String(t).trim()) || "Residential";
    const jk = `${row._enrichDistrict}\0${row._enrichType}`;
    if (!jobs.has(jk)) jobs.set(jk, []);
    jobs.get(jk).push(row);
  }

  const { browser, context } = await launchPortalBrowser();
  try {
    for (const [jk, jobListings] of [...jobs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (JOB_FILTER && !jk.includes(JOB_FILTER)) continue;
      jobListings.sort((a, b) => Number(a.listingPage || 0) - Number(b.listingPage || 0));
      await processJob(context, jobListings, byKey, listings);
    }
  } finally {
    await browser.close();
  }

  saveProgress({ byKey });
  const final = writeApproved2026(listings, byKey);
  console.log("done approved-2026", final.total, final.byDistrict);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});