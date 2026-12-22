// Phase 1: TG-RERA search → lists/tg-listings.json (Greater Hyderabad districts + housing types)
const fs = require("fs");
const path = require("path");
const { districtsFromEnv } = require("./lib/tg-districts");
const { projectTypesFromEnv, ensureJobs, migrateLegacyProgress, buildJobs } = require("./lib/tg-pull-scope");
const { FILES, DATA_ROOT, ensureDataDirs } = require("./lib/tg-paths");
const { launchPortalBrowser, prepareSearchForm, submitSearchWithCaptcha, maximizeWindow } = require("./lib/tg-browser-session");
const { normalizeListingRow } = require("./lib/tg-search-parse");
const {
  extractPageInvestigated,
  goNextPageInvestigated,
  diagnoseListPage,
  waitForGridReady,
} = require("./lib/tg-page-investigate");

const MAX_PAGES = Number(process.argv.find((a) => a.startsWith("--limit-pages="))?.split("=")[1] || "0") || 0;

function listingKey(row) {
  if (row.detailUrl) return `url:${row.detailUrl}`;
  if (row.rera && row.rera !== "NA") return `rera:${row.rera}`;
  return `fallback:${row.tgId || ""}:${row.project}:${row.promoter}`;
}

function loadProgress() {
  if (!fs.existsSync(FILES.pullProgress)) {
    return { scope: "greater-hyderabad", jobs: [], byRera: {}, pageFailures: [] };
  }
  const p = JSON.parse(fs.readFileSync(FILES.pullProgress, "utf8"));
  delete p.searchDone;
  if (!p.byRera) p.byRera = {};
  if (!p.pageFailures) p.pageFailures = [];
  if (!p.jobs) p.jobs = [];
  return p;
}

const LOCK_FILE = path.join(DATA_ROOT, "lists", ".pull-tg-listings.lock");

function acquirePullLock() {
  fs.mkdirSync(path.dirname(LOCK_FILE), { recursive: true });
  if (fs.existsSync(LOCK_FILE)) {
    try {
      const prior = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8"));
      process.kill(prior.pid, 0);
      console.error(
        `Another listing pull is running (pid ${prior.pid}, since ${prior.at}). Stop it before starting a new pull.`,
      );
      process.exit(1);
    } catch {
      fs.unlinkSync(LOCK_FILE);
    }
  }
  fs.writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }, null, 2));
}

function releasePullLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const prior = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8"));
      if (prior.pid === process.pid) fs.unlinkSync(LOCK_FILE);
    }
  } catch {
    /* ignore */
  }
}

function saveProgress(progress) {
  fs.mkdirSync(path.dirname(FILES.pullProgress), { recursive: true });
  const expected = Object.keys(progress.byRera || {}).length;
  const tmp = `${FILES.pullProgress}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(progress, null, 2));
  try {
    if (fs.existsSync(FILES.pullProgress)) fs.unlinkSync(FILES.pullProgress);
  } catch {
  }
  fs.renameSync(tmp, FILES.pullProgress);
  const saved = JSON.parse(fs.readFileSync(FILES.pullProgress, "utf8"));
  const onDisk = Object.keys(saved.byRera || {}).length;
  if (onDisk !== expected) {
    console.error(`WARN: progress save mismatch memory=${expected} disk=${onDisk}`);
  }
}

function writeListings(progress, districts, projectTypes) {
  const projects = Object.values(progress.byRera).sort((a, b) =>
    String(a.searchDistrict || a.districtLabel).localeCompare(String(b.searchDistrict || b.districtLabel)),
  );
  fs.writeFileSync(
    FILES.listings,
    JSON.stringify(
      {
        pulledAt: new Date().toISOString(),
        scope: progress.scope || "greater-hyderabad",
        districts: districts.map((d) => d.label),
        projectTypeFilter: projectTypes,
        note: "Merged TG-RERA grid pulls; dedupe by PrintPreview URL. Commercial and Plotted are not pulled unless added to TG_PROJECT_TYPES.",
        total: projects.length,
        projects,
      },
      null,
      2,
    ),
  );
}

function recordPageFailure(progress, job, pageNum, reason, detail) {
  progress.pageFailures.push({
    district: job.district,
    projectType: job.projectType,
    pageNum,
    reason,
    detail,
    at: new Date().toISOString(),
  });
  saveProgress(progress);
}

async function skipToPage(page, targetPage, progress, job) {
  if (targetPage <= 1) return 1;
  process.stdout.write(`Skipping to page ${targetPage} (resume)…\n`);
  let pageNum = 1;
  while (pageNum < targetPage) {
    const nav = await goNextPageInvestigated(page, pageNum);
    if (!nav.ok) {
      recordPageFailure(progress, job, pageNum, nav.reason || "skip_failed", nav.diag || nav.report);
      process.stdout.write(`Resume stopped at page ${pageNum}: ${nav.reason}\n`);
      return pageNum;
    }
    pageNum += 1;
    const check = await diagnoseListPage(page);
    process.stdout.write(`  skip landed page ${pageNum}: ${check.dataRowCount} data rows\n`);
  }
  return pageNum;
}

async function pullOneJob(page, progress, job, limitPages, districts, projectTypes) {
  await prepareSearchForm(page, { districtLabel: job.district, projectType: job.projectType });
  await maximizeWindow(page);
  process.stdout.write(`\nSearch: ${job.district} + ${job.projectType} (CAPTCHA)…\n`);
  try {
    await submitSearchWithCaptcha(page);
  } catch (err) {
    const failDiag = await diagnoseListPage(page);
    if (failDiag.dataRowCount === 0 && !failDiag.invalidCaptcha) {
      process.stdout.write(
        `CAPTCHA stopped but grid empty — treating as no records (${job.district} + ${job.projectType}).\n`,
      );
      job.status = "done";
      saveProgress(progress);
      return;
    }
    throw err;
  }

  const ready = await waitForGridReady(page, { pageNum: 1, maxMs: 60_000 });
  let afterSearch = ready.diag || (await diagnoseListPage(page));
  if (afterSearch.dataRowCount === 0) {
    await page.waitForTimeout(2000);
    afterSearch = await diagnoseListPage(page);
  }
  const emptyResult =
    afterSearch.dataRowCount === 0 &&
    (afterSearch.noRecordsBanner || ready.ok) &&
    !afterSearch.captchaVisible &&
    !afterSearch.invalidCaptcha;
  if (emptyResult) {
    process.stdout.write(`No records for ${job.district} + ${job.projectType} — job done.\n`);
    job.status = "done";
    saveProgress(progress);
    return;
  }

  let pageNum = 1;
  let stalePageCount = 0;
  let lastTraverse = null;
  const resumeFrom = Number(job.pagesDone || 0);
  if (resumeFrom > 0) {
    pageNum = await skipToPage(page, resumeFrom + 1, progress, job);
  }

  while (true) {
    if (limitPages && pageNum > limitPages) break;

    const extracted = await extractPageInvestigated(page, pageNum);
    if (!extracted.ok) {
      recordPageFailure(progress, job, pageNum, extracted.reason || "extract_failed", {
        error: extracted.error?.message,
        diag: extracted.diag,
      });
      process.stdout.write(
        `page ${pageNum} FAILED (${extracted.reason}) — see lists/page-investigations/. Stopping job.\n`,
      );
      break;
    }

    const { grid } = extracted;
    const diag = extracted.diag || (await diagnoseListPage(page));
    const traverse = diag.pageTraverse;

    let added = 0;
    for (const raw of grid.rows) {
      const row = normalizeListingRow(raw, { districtLabel: job.district });
      const key = listingKey(row);
      if (!key || key === "fallback::") continue;
      const merged = {
        ...row,
        listingPage: pageNum,
        searchDistrict: job.district,
        searchProjectType: job.projectType,
      };
      if (!progress.byRera[key]) added += 1;
      progress.byRera[key] = merged;
    }

    job.pagesDone = pageNum;
    progress.currentJob = { district: job.district, projectType: job.projectType };
    saveProgress(progress);
    writeListings(progress, districts, projectTypes);

    process.stdout.write(
      `[${job.district} / ${job.projectType}] page ${pageNum}: +${added} new, ${grid.rows.length} parsed, total ${Object.keys(progress.byRera).length} unique\n`,
    );

    const traverseStuck = traverse && traverse === lastTraverse && added === 0;
    if (added === 0) {
      stalePageCount += 1;
      if (stalePageCount >= 2 || traverseStuck) {
        process.stdout.write("Last page reached (no new rows / pager exhausted).\n");
        job.status = "done";
        break;
      }
    } else {
      stalePageCount = 0;
    }
    lastTraverse = traverse;

    if (limitPages && pageNum >= limitPages) {
      if (process.argv.includes("--probe")) job.status = "done";
      break;
    }

    const nav = await goNextPageInvestigated(page, pageNum);
    if (!nav.ok) {
      recordPageFailure(progress, job, pageNum, nav.reason || "pager_end", nav.diag);
      process.stdout.write(
        nav.reason === "no_pager_control"
          ? "No further pages (pager missing — likely last page).\n"
          : `Stopped after page ${pageNum}: ${nav.reason}\n`,
      );
      job.status = "done";
      break;
    }
    pageNum += 1;
  }

  saveProgress(progress);
  writeListings(progress, districts, projectTypes);
}

async function main() {
  acquirePullLock();
  process.on("exit", releasePullLock);
  process.on("SIGINT", () => {
    releasePullLock();
    process.exit(130);
  });
  ensureDataDirs();
  const districts = districtsFromEnv();
  const projectTypes = projectTypesFromEnv();
  process.stdout.write(`Data root: ${DATA_ROOT}\n`);
  process.stdout.write(`Districts: ${districts.map((d) => d.label).join(", ")}\n`);
  process.stdout.write(`Project types: ${projectTypes.join(" | ")}\n`);

  let progress = loadProgress();
  progress.scope = "greater-hyderabad";

  const limitPages = MAX_PAGES || (process.argv.includes("--probe") ? 1 : 0);

  if (process.argv.includes("--fresh")) {
    progress = {
      scope: "greater-hyderabad",
      jobs: buildJobs(districts, projectTypes),
      byRera: {},
      pageFailures: [],
    };
    saveProgress(progress);
  } else {
    ensureJobs(progress, districts, projectTypes);
    migrateLegacyProgress(progress, projectTypes);
    saveProgress(progress);
  }

  if (process.argv.includes("--list-jobs")) {
    for (const j of progress.jobs) {
      console.log(j.status, j.district, j.projectType, "pages", j.pagesDone);
    }
    return;
  }

  const pending = progress.jobs.filter((j) => j.status !== "done");
  process.stdout.write(`Jobs: ${progress.jobs.length} total, ${pending.length} pending\n`);

  const { browser, page } = await launchPortalBrowser();
  try {
    for (const job of pending) {
      await pullOneJob(page, progress, job, limitPages || 0, districts, projectTypes);
      writeListings(progress, districts, projectTypes);
    }
    writeListings(progress, districts, projectTypes);
    console.log("wrote", FILES.listings, "total", Object.keys(progress.byRera).length);
    if (progress.pageFailures?.length) {
      console.log(
        "page failures:",
        progress.pageFailures.length,
        "see",
        path.join(DATA_ROOT, "lists/page-investigations"),
      );
    }
  } finally {
    await browser.close();
    releasePullLock();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});