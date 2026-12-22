// Phase 1: HTTP scan of MahaRERA search (Mumbai City + Mumbai Suburban) → lists/maha-listings.json
const fs = require("fs");
const path = require("path");
const { STATE_ID, DISTRICTS } = require("./lib/maha-districts");
const { parseSearchHtml } = require("./lib/maha-search-parse");
const { FILES } = require("./lib/maha-paths");

const DELAY_MS = Number(process.env.MAHA_DELAY_MS || "650");
const CONCURRENCY = Math.max(
  1,
  Number(process.argv.find((a) => a.startsWith("--concurrency="))?.split("=")[1] || process.env.MAHA_CONCURRENCY || "1"),
);
const MAX_RETRIES = 10;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function searchUrl(districtId, page) {
  const u = new URL("https://www.maharera.maharashtra.gov.in/projects-search-result");
  u.searchParams.set("project_state", STATE_ID);
  u.searchParams.set("project_district", districtId);
  u.searchParams.set("page", String(page));
  u.searchParams.set("op", "");
  return u.toString();
}

async function fetchPage(districtId, page) {
  const url = searchUrl(districtId, page);
  let lastErr;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "en-IN,en;q=0.9",
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const parsed = parseSearchHtml(html);
      if (!parsed.projects.length) throw new Error("empty project list");
      return { page, parsed };
    } catch (err) {
      lastErr = err;
      await sleep(Math.min(12000, 2000 * attempt));
    }
  }
  throw lastErr;
}

function parseArgs() {
  const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1]?.trim();
  const limitPages = Number(process.argv.find((a) => a.startsWith("--limit-pages="))?.split("=")[1] || "0");
  const progressFile =
    process.argv.find((a) => a.startsWith("--progress-file="))?.split("=")[1]?.trim() || FILES.pullProgress;
  const skipListingsWrite = process.argv.includes("--skip-listings-write");
  return { only, limitPages, progressFile, skipListingsWrite };
}

function loadProgress(progressFile) {
  if (!fs.existsSync(progressFile)) {
    return { districts: {}, byRera: {} };
  }
  const progress = JSON.parse(fs.readFileSync(progressFile, "utf8"));
  for (const row of Object.values(progress.byRera || {})) {
    if (!row.listingLastModified && row.lastModified) row.listingLastModified = row.lastModified;
  }
  return progress;
}

function writeListings(progress) {
  const projects = Object.values(progress.byRera).sort((a, b) =>
    String(a.rera).localeCompare(String(b.rera)),
  );
  fs.mkdirSync(path.dirname(FILES.listings), { recursive: true });
  fs.writeFileSync(
    FILES.listings,
    JSON.stringify(
      {
        pulledAt: new Date().toISOString(),
        districts: DISTRICTS.map((d) => d.label),
        total: projects.length,
        note: "Search-card listing only. Use enrich-maha-registration.js for Date of Registration.",
        projects,
      },
      null,
      2,
    ),
  );
}

function saveProgress(progress, progressFile, skipListingsWrite) {
  fs.mkdirSync(path.dirname(progressFile), { recursive: true });
  fs.writeFileSync(progressFile, JSON.stringify(progress, null, 2));
  if (!skipListingsWrite && progressFile === FILES.pullProgress) {
    writeListings(progress);
  }
}

function applyPageRows(district, progress, state, parsed) {
  for (const row of parsed.projects) {
    state.scanned += 1;
    progress.byRera[row.rera] = {
      ...row,
      districtLabel: district.label,
      state: "MAHARASHTRA",
      listingLastModified: row.lastModified,
      status: "Registered",
      source: "MahaRERA project search",
    };
  }
  state.stored = Object.keys(progress.byRera).length;
}

async function pullDistrictSequential(district, progress, limitPages, progressFile, skipListingsWrite) {
  const key = district.label;
  if (!progress.districts[key]) {
    progress.districts[key] = { nextPage: 1, pageCount: 0, scanned: 0, stored: 0, done: false };
  }
  const state = progress.districts[key];
  if (state.done) {
    console.log("skip done", key);
    return;
  }

  let page = state.nextPage || 1;
  let pageCount = state.pageCount || 0;

  while (true) {
    if (limitPages && page > limitPages) break;
    if (pageCount && page > pageCount) {
      state.done = true;
      break;
    }

    process.stdout.write(`listings ${key} page ${page}${pageCount ? `/${pageCount}` : ""}\n`);
    const { parsed } = await fetchPage(district.id, page);
    if (!pageCount && parsed.pageCount) {
      pageCount = parsed.pageCount;
      state.pageCount = pageCount;
    }

    applyPageRows(district, progress, state, parsed);

    page += 1;
    state.nextPage = page;
    saveProgress(progress, progressFile, skipListingsWrite);
    await sleep(DELAY_MS);
  }

  if (pageCount && page > pageCount) state.done = true;
  saveProgress(progress, progressFile, skipListingsWrite);
  console.log("district", key, { scanned: state.scanned, stored: state.stored, done: state.done });
}

async function pullDistrictConcurrent(district, progress, limitPages, progressFile, skipListingsWrite) {
  const key = district.label;
  if (!progress.districts[key]) {
    progress.districts[key] = { nextPage: 1, pageCount: 0, scanned: 0, stored: 0, done: false };
  }
  const state = progress.districts[key];
  if (state.done) {
    console.log("skip done", key);
    return;
  }

  let pageCount = state.pageCount || 0;
  let startPage = state.nextPage || 1;

  if (!pageCount) {
    process.stdout.write(`listings ${key} page ${startPage} (probe pageCount)\n`);
    const { parsed } = await fetchPage(district.id, startPage);
    pageCount = parsed.pageCount || 0;
    state.pageCount = pageCount;
    applyPageRows(district, progress, state, parsed);
    startPage += 1;
    state.nextPage = startPage;
    saveProgress(progress, progressFile, skipListingsWrite);
  }

  const endPage = limitPages ? Math.min(limitPages, pageCount) : pageCount;
  if (!endPage) {
    console.warn("no pageCount for", key);
    return;
  }

  console.log(`listings ${key} concurrent=${CONCURRENCY} pages ${startPage}-${endPage}/${pageCount}`);

  for (let batchStart = startPage; batchStart <= endPage; batchStart += CONCURRENCY) {
    const pages = [];
    for (let p = batchStart; p < batchStart + CONCURRENCY && p <= endPage; p++) pages.push(p);

    const settled = await Promise.allSettled(pages.map((p) => fetchPage(district.id, p)));
    const results = [];
    for (let i = 0; i < pages.length; i++) {
      const outcome = settled[i];
      if (outcome.status === "fulfilled") {
        results.push(outcome.value);
        continue;
      }
      process.stdout.write(`listings ${key} retry page ${pages[i]} (${outcome.reason?.message || outcome.reason})\n`);
      await sleep(3000);
      results.push(await fetchPage(district.id, pages[i]));
    }
    results.sort((a, b) => a.page - b.page);
    for (const { parsed } of results) {
      applyPageRows(district, progress, state, parsed);
    }

    state.nextPage = pages[pages.length - 1] + 1;
    saveProgress(progress, progressFile, skipListingsWrite);
    process.stdout.write(
      `listings ${key} through page ${pages[pages.length - 1]}/${pageCount} (stored ${state.stored})\n`,
    );

    if (batchStart + CONCURRENCY <= endPage) {
      await sleep(DELAY_MS);
    }
  }

  if (state.nextPage > endPage) state.done = true;
  saveProgress(progress, progressFile, skipListingsWrite);
  console.log("district", key, { scanned: state.scanned, stored: state.stored, done: state.done });
}

async function pullDistrict(district, progress, limitPages, progressFile, skipListingsWrite) {
  if (CONCURRENCY <= 1) {
    await pullDistrictSequential(district, progress, limitPages, progressFile, skipListingsWrite);
  } else {
    await pullDistrictConcurrent(district, progress, limitPages, progressFile, skipListingsWrite);
  }
}

async function main() {
  const { only, limitPages, progressFile, skipListingsWrite } = parseArgs();
  const progress = loadProgress(progressFile);
  const districts = DISTRICTS.filter((d) => !only || d.label.toLowerCase().includes(only.toLowerCase()));

  console.log("progress file:", progressFile, "concurrency:", CONCURRENCY, "delay ms:", DELAY_MS);

  for (const district of districts) {
    await pullDistrict(district, progress, limitPages, progressFile, skipListingsWrite);
    await sleep(1000);
  }

  saveProgress(progress, progressFile, skipListingsWrite);
  if (progressFile === FILES.pullProgress) {
    writeListings(progress);
  }
  console.log("wrote", progressFile, "byRera", Object.keys(progress.byRera).length);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
