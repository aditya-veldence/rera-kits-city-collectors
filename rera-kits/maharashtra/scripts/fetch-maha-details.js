// Mumbai MahaRERA full capture: wave 1 = portal APIs + HTML, wave 2 = PDF downloads (Mumbai 612 scope only).
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { FILES, projectDir, ROOT } = require("./lib/maha-paths");
const {
  launchPortalBrowser,
  waitForPublicView,
  startCaptchaWatch,
  apiPost,
  sessionTokenSecondsLeft,
} = require("./lib/maha-browser-session");
const { notify } = require("./lib/maha-notify");
const { scrapeMahaPublicPage } = require("./lib/maha-page-scrape");
const {
  endpointsForProject,
  parseActiveSections,
  buildApiIndex,
} = require("./lib/maha-endpoint-plan");
const { loadDetailsProgress, saveDetailsProgress, docsDoneMap, docsDone } = require("./lib/maha-details-progress");
const {
  DOC_FOLDERS,
  safeFile,
  classifyDocument,
  ensureDocFolders,
  dedupeProjectFiles,
} = require("./lib/maha-doc-folders");
const { collectDmsDownloads, dedupeDownloads, downloadDmsBlob } = require("./lib/maha-spa-documents");
const { KNOWN_DOC_TYPES, fetchProjectDocument } = require("./lib/maha-documents");
const { pickRegistrationDate } = require("./lib/maha-public-api");
const { saveUploadedViewDocuments } = require("./lib/maha-uploaded-documents");
const { captureClickDocuments } = require("./lib/maha-click-capture");
const { USER_PROFILE_ENDPOINTS } = require("./lib/maha-public-view-endpoints");
const rateGuard = require("./lib/maha-rate-guard");
const { isSkipped, inPass, passIncludesProjectDocuments, PASS, passName } = require("./lib/maha-skip");

// Page-load mode navigates the shared tab per project, so it cannot run in parallel.
{
  const num = (name) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1]) || 0;
  const apiOnly = process.argv.includes("--api-only");
  rateGuard.setLimits({ concurrency: apiOnly ? num("concurrency") || 4 : 1, rps: num("rps") });
}

/** Endpoints that 404 for several projects in a row don't exist on the public service; skip them. */
const endpoint404Streak = new Map();
const SKIP_AFTER_404S = 3;

const WAVE = Number(process.argv.find((a) => a.startsWith("--wave="))?.split("=")[1] || process.env.WAVE || "0");
const SAVE_HTML = !process.argv.includes("--no-html");
const API_ONLY = process.argv.includes("--api-only");
/** Longer than the 15-minute CAPTCHA wait, so a pending session refresh is not a stall. */
const STALL_MS = 20 * 60_000;
const PROGRESS_WARN_MS = 10 * 60_000;
const DOC_DELAY_MS = Number(process.env.MAHA_FETCH_DOC_DELAY_MS || "60");
const PILOT_LIST = path.join(__dirname, "..", "lists", "maha-details-pilot-projects.json");

function arg(name) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1]?.trim();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function rebuildApproved2026() {
  spawnSync(process.execPath, [path.join(__dirname, "build-maha-approved-2026.js")], {
    stdio: "pipe",
    encoding: "utf8",
  });
}

function loadTargets() {
  if (process.argv.includes("--pilot") && fs.existsSync(PILOT_LIST)) {
    const pilot = JSON.parse(fs.readFileSync(PILOT_LIST, "utf8"));
    const listings = JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
    const byView = new Map(listings.map((p) => [String(p.viewId), p]));
    return (pilot.projects || []).map((p) => ({
      ...byView.get(String(p.viewId)),
      ...p,
      viewUrl: p.viewUrl || `https://maharerait.maharashtra.gov.in/public/project/view/${p.viewId}`,
    }));
  }
  const scope = arg("scope") || "approved-2026";
  if (scope === "all-listings") {
    return JSON.parse(fs.readFileSync(FILES.listings, "utf8")).projects || [];
  }
  rebuildApproved2026();
  if (!fs.existsSync(FILES.approved2026)) throw new Error("missing approved-2026.json");
  const { filterProjects } = require("./lib/maha-project-filter");
  return filterProjects(JSON.parse(fs.readFileSync(FILES.approved2026, "utf8")).projects || []);
}

function resetProgressForViews(progress, viewIds) {
  for (const id of viewIds) {
    delete progress.wave1Done[String(id)];
    delete progress.wave2Done[String(id)];
  }
}

function enrichRow(row) {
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

async function openSession(captchaViewId) {
  const { browser, page } = await launchPortalBrowser();
  await page.goto(`https://maharerait.maharashtra.gov.in/public/project/view/${captchaViewId}`, {
    waitUntil: "load",
    timeout: 120000,
  });
  process.stdout.write(
    "Solve CAPTCHA in Chrome. Waiting up to 10 minutes for Project Details…\n",
  );
  const ok = await waitForPublicView(page, 60 * 60_000);
  if (!ok) {
    await browser.close();
    throw new Error("CAPTCHA / public view timeout");
  }
  return { browser, page };
}

async function fetchEndpoint(page, endpoint, viewId) {
  const body = { projectId: Number(viewId) };
  try {
    const res = await apiPost(page, endpoint, body);
    const root = res.json?.responseObject ?? res.json?.data ?? res.json;
    const ok =
      res.status === 200 &&
      res.json &&
      !res.json.raw &&
      root != null &&
      (typeof root !== "object" || Object.keys(root).length > 0);
    return { endpoint, status: res.status, ok, json: res.json };
  } catch (err) {
    if (err instanceof rateGuard.RateLimitAbort) throw err;
    return { endpoint, status: 0, ok: false, error: err.message };
  }
}

function findUserProfileId(bundle) {
  const sources = [
    bundle.getProjectGeneralDetailsByProjectId?.responseObject,
    bundle.getProjectAndAssociatedPromoterDetails?.responseObject?.projectDetails?.projectGeneralDetails,
  ];
  for (const s of sources) {
    const id = s?.userProfileId ?? s?.projectGeneralDetails?.userProfileId;
    if (id) return Number(id);
  }
  return null;
}

async function wave1Project(page, row) {
  const viewId = String(row.viewId);
  const folder = projectDir(row, viewId);
  ensureDocFolders(folder);
  const extractDir = path.join(folder, "extract");
  const apiDir = path.join(extractDir, "api");
  fs.mkdirSync(apiDir, { recursive: true });

  fs.writeFileSync(
    path.join(extractDir, "listing-card.json"),
    JSON.stringify(
      {
        source: "maha-listings.json / approved-2026",
        savedAt: new Date().toISOString(),
        listing: row,
      },
      null,
      2,
    ),
  );

  if (row.generalDetails && Object.keys(row.generalDetails).length) {
    fs.writeFileSync(
      path.join(extractDir, "enrich-general-details.json"),
      JSON.stringify(row.generalDetails, null, 2),
    );
  }

  let pageScrape = null;
  if (!API_ONLY) {
    await page.goto(`https://maharerait.maharashtra.gov.in/public/project/view/${viewId}`, {
      waitUntil: "load",
      timeout: 120000,
    });
    await waitForPublicView(page, 120_000);
    pageScrape = await scrapeMahaPublicPage(page);
    fs.writeFileSync(path.join(extractDir, "maha-portal-sections.json"), JSON.stringify(pageScrape, null, 2));
    if (pageScrape?.labelValuePairs?.length) {
      const lines = pageScrape.labelValuePairs.map((p) => `${p.label}: ${p.value}`);
      fs.writeFileSync(path.join(extractDir, "page-visible-fields.txt"), `${lines.join("\n")}\n`, "utf8");
    }
    if (SAVE_HTML) {
      const html = await page.content();
      fs.writeFileSync(path.join(extractDir, "project-view.html"), html, "utf8");
    }
  }

  const endpointList = endpointsForProject({ probeCatalog: true });
  const endpointResults = {};
  const nativeBundle = {};
  let okCount = 0;

  for (const endpoint of endpointList) {
    if ((endpoint404Streak.get(endpoint) || 0) >= SKIP_AFTER_404S) continue;
    const result = await fetchEndpoint(page, endpoint, viewId);
    endpoint404Streak.set(endpoint, result.status === 404 ? (endpoint404Streak.get(endpoint) || 0) + 1 : 0);
    endpointResults[endpoint] = {
      status: result.status,
      ok: result.ok,
      error: result.error,
    };
    if (result.json) {
      fs.writeFileSync(path.join(apiDir, `${endpoint}.json`), JSON.stringify(result.json, null, 2));
      if (result.ok) nativeBundle[endpoint] = result.json;
    } else if (result.error) {
      fs.writeFileSync(
        path.join(apiDir, `${endpoint}.error.json`),
        JSON.stringify({ error: result.error, status: result.status }, null, 2),
      );
    }
    if (result.ok) okCount += 1;
    await sleep(20);
  }

  const userProfileId = findUserProfileId(nativeBundle);
  if (userProfileId) {
    for (const endpoint of USER_PROFILE_ENDPOINTS) {
      try {
        const res = await apiPost(page, endpoint, { projectId: Number(viewId), userProfileId });
        endpointResults[endpoint] = { status: res.status, ok: res.status === 200 };
        fs.writeFileSync(path.join(apiDir, `${endpoint}.json`), JSON.stringify(res.json, null, 2));
        if (res.status === 200) {
          nativeBundle[endpoint] = res.json;
          okCount += 1;
        }
      } catch (err) {
        if (err instanceof rateGuard.RateLimitAbort) throw err;
        endpointResults[endpoint] = { status: 0, ok: false, error: err.message };
      }
    }
  }

  fs.writeFileSync(path.join(extractDir, "maha-native-bundle.json"), JSON.stringify(nativeBundle, null, 2));
  const apiIndex = buildApiIndex(endpointResults, apiDir);
  fs.writeFileSync(path.join(extractDir, "maha-api-index.json"), JSON.stringify(apiIndex, null, 2));

  const sectionListJson = loadApiJson(folder, "getProjectSectionList");
  const sectionStatusJson = loadApiJson(folder, "getProjectSectionStatus");
  const activePortalSections = parseActiveSections(sectionListJson);

  const generalPath = path.join(apiDir, "getProjectGeneralDetailsByProjectId.json");
  let generalFlat = row.generalDetails || {};
  if (fs.existsSync(generalPath)) {
    try {
      const g = JSON.parse(fs.readFileSync(generalPath, "utf8"));
      const reg = pickRegistrationDate(g);
      generalFlat = g?.responseObject || g?.data || g;
      row = {
        ...row,
        dateOfRegistration: row.dateOfRegistration || reg.iso,
        dateOfRegistrationDisplay: row.dateOfRegistrationDisplay || reg.raw,
      };
    } catch {
      /* keep row */
    }
  }

  const details = {
    jurisdiction: "MahaRERA",
    captureVersion: "maha-full-capture-v1",
    storagePolicy:
      "Mumbai MahaRERA only: extract/api for every endpoint; page scrape for UI-only fields; PDFs in standard document folders under this project.",
    project: row.project,
    promoter: row.promoter,
    rera: row.rera,
    district: row.district || row.districtLabel,
    pincode: row.pincode,
    viewId,
    viewUrl: row.viewUrl,
    dateOfRegistration: row.dateOfRegistration,
    dateOfRegistrationDisplay: row.dateOfRegistrationDisplay,
    approvedOn: row.dateOfRegistration,
    listingLastModified: row.listingLastModified || row.lastModified,
    generalDetails: generalFlat,
    mahaPortal: {
      activeSections: activePortalSections,
      sectionListPresent: Boolean(sectionListJson),
      sectionStatusPresent: Boolean(sectionStatusJson),
      pageSectionCount: pageScrape?.sectionTitles?.length || 0,
      pageTableCount: pageScrape?.tables?.length || 0,
      labelValuePairCount: pageScrape?.labelValuePairs?.length || 0,
    },
    publicViewEndpoints: endpointResults,
    endpointsOk: okCount,
    endpointsTotal: endpointList.length,
    endpointsWithData: Object.entries(endpointResults)
      .filter(([, m]) => m.ok)
      .map(([name]) => name),
    documents: [],
    savedDocuments: [],
    documentCounts: Object.fromEntries(DOC_FOLDERS.map((f) => [f, 0])),
    fetchedAt: new Date().toISOString(),
    fetchWave: 1,
  };

  fs.writeFileSync(path.join(folder, "extract", "details.json"), JSON.stringify(details, null, 2));
  fs.appendFileSync(
    FILES.detailsIndex,
    `${JSON.stringify({ viewId, rera: row.rera, project: row.project, wave: 1, at: details.fetchedAt })}\n`,
  );

  return { viewId, folder, okCount };
}

function loadApiJson(folder, endpoint) {
  const p = path.join(folder, "extract", "api", `${endpoint}.json`);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function documentsFromApiFolder(folder) {
  const apiDir = path.join(folder, "extract", "api");
  let downloads = [];
  if (!fs.existsSync(apiDir)) return downloads;
  for (const name of fs.readdirSync(apiDir)) {
    if (!name.endsWith(".json")) continue;
    const endpoint = name.replace(/\.json$/, "");
    const json = loadApiJson(folder, endpoint);
    if (!json) continue;
    const root = json.responseObject ?? json.data ?? json;
    collectDmsDownloads(root, downloads, endpoint);
  }
  return dedupeDownloads(downloads);
}

function writeDocumentsMd(folder, savedDocuments) {
  const lines = [
    "# MahaRERA documents",
    "",
    "| Folder | File | Label | Source | Status |",
    "|---|---|---|---|---|",
  ];
  for (const doc of savedDocuments) {
    lines.push(
      `| ${doc.folder} | ${String(doc.file || "").replace(/\|/g, "/")} | ${String(doc.label || "").replace(/\|/g, "/")} | ${doc.source || ""} | ${doc.status || ""} |`,
    );
  }
  fs.writeFileSync(path.join(folder, "extract", "documents.md"), `${lines.join("\n")}\n`);
}

/** Seconds left on the cached session token (kept even after the portal page logs itself out). */
async function tokenSecondsLeft() {
  return sessionTokenSecondsLeft();
}

/** Public-view token lasts ~100 min; reload (one CAPTCHA) shortly before it expires. */
async function ensureFreshSession(page, viewId, minSeconds = 300) {
  if ((await tokenSecondsLeft(page)) > minSeconds) return;
  await page.goto(`https://maharerait.maharashtra.gov.in/public/project/view/${viewId}`, {
    waitUntil: "load",
    timeout: 120000,
  });
  // The CAPTCHA watch keeps alerting meanwhile; give the user time rather than restarting.
  if (!(await waitForPublicView(page, 60 * 60_000))) throw new Error("CAPTCHA not solved for session refresh");
}

/**
 * Run wave 1 or 2 over rows with MAHA_CONCURRENCY parallel workers sharing one page/session.
 * Token refresh happens only between projects with no work in flight; rate-limit trips during
 * a project leave it pending for retry; failures get one retry pass at the end.
 */
async function runWavePool(page, rows, wave, progress) {
  const doneMap = wave === 1 ? progress.wave1Done : docsDoneMap(progress, PASS);
  const total = rows.length;
  const label = wave === "pipe" ? "project" : `wave${wave}`;
  const markDone = (w, result) => {
    const map = w === 1 ? progress.wave1Done : docsDoneMap(progress, PASS);
    map[result.viewId] =
      w === 1
        ? { at: new Date().toISOString(), endpointsOk: result.okCount, folder: path.basename(result.folder) }
        : { at: new Date().toISOString(), saved: result.saved, listed: result.listed };
  };
  // Returns false when a rate-limit trip happened mid-step, so the project is retried.
  const runStep = async (w, full) => {
    const tripsBefore = rateGuard.snapshot();
    const result = await (w === 1 ? wave1Project : wave2Project)(page, full);
    if (rateGuard.snapshot() !== tripsBefore) return false;
    markDone(w, result);
    return true;
  };
  let started = 0;
  let finished = 0;
  let active = 0;
  let refreshing = null;
  let lastViewId = String(rows[0]?.viewId ?? "");
  const retry = [];
  const stopCaptchaWatch = startCaptchaWatch(page, () => lastViewId);

  const maybeRefresh = async (viewId) => {
    if (!API_ONLY) return;
    if (refreshing) return refreshing;
    if ((await tokenSecondsLeft(page)) > 600) return;
    refreshing = (async () => {
      while (active > 0) await sleep(500);
      process.stdout.write("token expiring: refreshing session between projects\n");
      await ensureFreshSession(page, viewId, 600);
    })();
    try {
      await refreshing;
    } finally {
      refreshing = null;
    }
  };

  const runOne = async (row, isRetry) => {
    const full = enrichRow(row);
    const viewId = String(full.viewId);
    lastViewId = viewId;
    await maybeRefresh(viewId);
    await rateGuard.gate();
    active += 1;
    started += 1;
    process.stdout.write(`${label} ${started}/${total}${isRetry ? " (retry)" : ""} ${viewId} ${full.project}\n`);
    try {
      let ok;
      if (wave === "pipe") {
        ok = progress.wave1Done[viewId] ? true : await runStep(1, full);
        if (ok) ok = await runStep(2, full);
      } else {
        ok = await runStep(wave, full);
      }
      if (!ok) retry.push(row);
    } catch (err) {
      if (err instanceof rateGuard.RateLimitAbort) throw err;
      if (/has been closed|browser has disconnected|Target closed/i.test(String(err?.message))) {
        saveDetailsProgress(progress);
        notify("Chrome closed", "The portal window was closed or crashed. Restarting the run: a CAPTCHA will follow.");
        await sleep(1500);
        process.exit(5);
      }
      if (!isRetry) retry.push(row);
      else progress.failed.push({ viewId, wave, error: err.message, at: new Date().toISOString() });
    } finally {
      active -= 1;
      finished += 1;
      rateGuard.markProgress();
      saveDetailsProgress(progress);
    }
  };

  const drain = async (queue, isRetry) => {
    const next = () => queue.shift();
    const loop = async () => {
      for (let row = next(); row; row = next()) {
        while (active >= rateGuard.state.concurrency) await sleep(200);
        await runOne(row, isRetry);
      }
    };
    const workers = Array.from({ length: Math.max(1, rateGuard.state.concurrency) }, loop);
    await Promise.all(workers);
  };

  // A hung request or wait must not stall the run silently: save and exit so it can be re-run.
  rateGuard.touch();
  rateGuard.markProgress();
  let warnedSlow = false;
  const watchdog = setInterval(async () => {
    const noProgress = rateGuard.progressIdleMs();
    if (noProgress < PROGRESS_WARN_MS) warnedSlow = false;
    else if (!warnedSlow) {
      warnedSlow = true;
      notify("No progress", `No project finished and no file saved for ${Math.round(noProgress / 60000)} min. Restarting at ${STALL_MS / 60000} min if it stays stuck.`);
    }
    if (rateGuard.idleMs() < STALL_MS && noProgress < STALL_MS) return;
    saveDetailsProgress(progress);
    const pageUrl = await rateGuard.withTimeout(Promise.resolve(page.url()), 5000, "page.url").catch(() => "unknown");
    const tokenLeft = await rateGuard.withTimeout(tokenSecondsLeft(page), 10_000, "token check").catch(() => "unknown");
    const report = { at: new Date().toISOString(), pageUrl, tokenSecondsLeft: tokenLeft, lastError: rateGuard.state.lastError };
    fs.appendFileSync(path.join(path.dirname(FILES.detailsFetchProgress), "maha-stall-log.jsonl"), `${JSON.stringify(report)}\n`);
    process.stdout.write(
      `\nSTALLED: no progress for ${STALL_MS / 60000} min. ${JSON.stringify(report)}\nProgress saved. Re-run the same command to resume.\n`,
    );
    notify("Stalled", `No progress for ${STALL_MS / 60000} min (page ${pageUrl}). Restarting the run: a CAPTCHA will follow.`);
    await new Promise((r) => setTimeout(r, 1500));
    process.exit(4);
  }, 60_000);

  try {
    await drain([...rows], false);
    if (retry.length) {
      process.stdout.write(`\nretrying ${retry.length} project(s) once\n`);
      await drain(retry.splice(0), true);
    }
  } catch (err) {
    if (!(err instanceof rateGuard.RateLimitAbort)) throw err;
    while (active > 0) await sleep(500);
    saveDetailsProgress(progress);
    process.stdout.write(`\nSTOPPED (rate limit). ${label}: ${Object.keys(doneMap).length} done. Re-run the same command to resume.\n`);
    process.exitCode = 3;
    return false;
  } finally {
    clearInterval(watchdog);
    stopCaptchaWatch();
  }
  return true;
}

async function wave2Project(page, row) {
  const viewId = String(row.viewId);
  const folder = projectDir(row, viewId);
  ensureDocFolders(folder);

  // Each page load costs a CAPTCHA; --api-only reuses the session token instead.
  if (!API_ONLY) {
    await page.goto(`https://maharerait.maharashtra.gov.in/public/project/view/${viewId}`, {
      waitUntil: "load",
      timeout: 120000,
    });
    await waitForPublicView(page, 120_000);
  }

  const uploaded = await saveUploadedViewDocuments(page, folder, viewId, { delayMs: DOC_DELAY_MS });

  const listed = [];
  const savedDocuments = [];
  for (const doc of uploaded.saved) {
    savedDocuments.push({
      folder: doc.folder,
      file: doc.file || "",
      label: `${doc.section}: ${doc.label || doc.fileName}`,
      source: "getUploadedDocuments-view",
      status: doc.status,
      bytes: doc.bytes,
    });
  }
  const notFetched = (d) =>
    !uploaded.saved.some((s) => s.documentId === d.documentId && ["saved", "skipped", "later pass"].includes(s.status));
  for (const doc of uploaded.listed.filter(notFetched)) {
    listed.push({
      folder: classifyDocument({ label: doc.label, fileName: doc.fileName, source: "getUploadedDocuments" }),
      fileName: doc.fileName,
      label: `${doc.section}: ${doc.label}`,
      source: "getUploadedDocuments-view",
      kind: "uploaded",
    });
    savedDocuments.push({
      folder: classifyDocument({ label: doc.label, fileName: doc.fileName, source: "getUploadedDocuments" }),
      file: "",
      label: `${doc.section}: ${doc.label}`,
      source: "getUploadedDocuments-view",
      status: "download failed",
    });
  }

  const alreadySaved = new Set(
    uploaded.saved.filter((s) => s.status === "saved").map((s) => String(s.documentId)),
  );
  if (!API_ONLY) try {
    const clicked = await captureClickDocuments(page, folder, { skipDocumentIds: alreadySaved });
    for (const doc of clicked.saved.filter((d) => d.status === "saved")) {
      savedDocuments.push({
        folder: doc.folder,
        file: doc.file,
        label: [doc.tab !== "main" ? doc.tab : "", doc.header, doc.row].filter(Boolean).join(": ").slice(0, 160),
        source: "click-capture",
        status: "saved",
        bytes: doc.bytes,
      });
    }
  } catch (err) {
    savedDocuments.push({ folder: "other", file: "", label: "click-capture", source: "click-capture", status: `error ${err.message}` });
  }

  for (const type of passIncludesProjectDocuments() ? KNOWN_DOC_TYPES : []) {
    listed.push({
      folder: classifyDocument({ type, label: type, source: "maharera-project-document" }),
      fileName: `${type}.pdf`,
      label: type,
      source: "maharera-project-document",
      kind: "maharera",
      type,
    });
  }

  const dmsItems = documentsFromApiFolder(folder).filter(
    (d) => !alreadySaved.has(String(d.documentId)) && !isSkipped(d) && inPass(d),
  );
  for (const d of dmsItems) {
    const isImage = /\.(jpe?g|png|gif|bmp|webp)$/i.test(d.fileName);
    listed.push({
      folder: isImage
        ? "promoter"
        : classifyDocument({
            label: d.label,
            fileName: d.fileName,
            key: d.label,
            source: "maharerait-dms",
          }),
      fileName: isImage && d.personName ? `Promoter - ${d.personName} - ${d.fileName}` : d.fileName,
      label: d.label,
      source: "maharerait-dms",
      kind: "dms",
      documentId: d.documentId,
    });
  }

  for (const item of listed) {
    if (item.kind === "maharera") {
      try {
        const doc = await fetchProjectDocument(viewId, item.type);
        if (!doc.pdf || doc.pdf.length < 500) {
          savedDocuments.push({ ...item, file: "", status: "missing" });
          continue;
        }
        const dest = path.join(folder, item.folder, safeFile(`${item.type}.pdf`));
        fs.writeFileSync(dest, doc.pdf);
        savedDocuments.push({
          ...item,
          file: path.relative(folder, dest).replace(/\\/g, "/"),
          bytes: doc.pdf.length,
          status: "saved",
        });
      } catch {
        savedDocuments.push({ ...item, file: "", status: "download failed" });
      }
      if (DOC_DELAY_MS) await sleep(DOC_DELAY_MS);
      continue;
    }

    const onDisk = path.join(folder, item.folder, safeFile(item.fileName));
    if (fs.existsSync(onDisk) && fs.statSync(onDisk).size >= 200) {
      savedDocuments.push({
        ...item,
        file: path.relative(folder, onDisk).replace(/\\/g, "/"),
        bytes: fs.statSync(onDisk).size,
        status: "saved",
      });
      continue;
    }
    try {
      const blob = await downloadDmsBlob(page, item.documentId, item.fileName);
      if (!blob.ok || !blob.bytes?.length) {
        savedDocuments.push({ ...item, file: "", status: "download failed" });
        continue;
      }
      const buf = Buffer.from(blob.bytes);
      if (buf.length < 200) {
        savedDocuments.push({ ...item, file: "", status: "too small" });
        continue;
      }
      const dest = path.join(folder, item.folder, safeFile(item.fileName));
      fs.writeFileSync(dest, buf);
      savedDocuments.push({
        ...item,
        file: path.relative(folder, dest).replace(/\\/g, "/"),
        bytes: buf.length,
        status: "saved",
      });
    } catch (err) {
      if (err instanceof rateGuard.RateLimitAbort) throw err;
      savedDocuments.push({ ...item, file: "", status: "download failed" });
    }
    if (DOC_DELAY_MS) await sleep(DOC_DELAY_MS);
  }

  dedupeProjectFiles(folder);
  for (const doc of savedDocuments) {
    if (doc.status === "saved" && doc.file && !fs.existsSync(path.join(folder, doc.file))) {
      doc.status = "duplicate removed";
    }
  }

  const documentCounts = Object.fromEntries(DOC_FOLDERS.map((f) => [f, 0]));
  for (const doc of savedDocuments) {
    if (doc.status === "saved" && doc.folder) documentCounts[doc.folder] += 1;
  }

  const detailsPath = path.join(folder, "extract", "details.json");
  let details = {};
  if (fs.existsSync(detailsPath)) {
    try {
      details = JSON.parse(fs.readFileSync(detailsPath, "utf8"));
    } catch {
      details = {};
    }
  }

  details = {
    ...details,
    documents: listed.map((d) => ({
      folder: d.folder,
      label: d.label,
      file: d.fileName,
      source: d.source,
    })),
    savedDocuments,
    documentCounts,
    fetchedAt: new Date().toISOString(),
    fetchWave: 2,
  };
  fs.writeFileSync(detailsPath, JSON.stringify(details, null, 2));
  writeDocumentsMd(folder, savedDocuments);
  fs.appendFileSync(
    FILES.detailsIndex,
    `${JSON.stringify({
      viewId,
      rera: row.rera,
      project: row.project,
      wave: 2,
      saved: savedDocuments.filter((d) => d.status === "saved").length,
      at: details.fetchedAt,
    })}\n`,
  );

  return {
    viewId,
    saved: savedDocuments.filter((d) => d.status === "saved").length,
    listed: listed.length,
  };
}

async function runWave1(targets, progress) {
  const pending = targets.filter((r) => !progress.wave1Done[String(r.viewId)]);
  if (!pending.length) {
    console.log("wave 1: nothing pending");
    return;
  }
  const captchaView = arg("captcha-view-id") || String(pending[0].viewId);
  const { browser, page } = await openSession(captchaView);
  await runWavePool(page, pending, 1, progress);
  await browser.close();
}

async function runWave2(targets, progress) {
  const pending = targets.filter((r) => {
    const id = String(r.viewId);
    return progress.wave1Done[id] && !docsDone(progress, PASS, id);
  });
  if (!pending.length) {
    console.log(`wave 2: nothing pending${PASS ? ` for pass ${PASS}` : ""} (complete wave 1 first)`);
    return;
  }

  const captchaView = arg("captcha-view-id") || String(pending[0].viewId);
  const { browser, page } = await openSession(captchaView);
  await runWavePool(page, pending, 2, progress);
  await browser.close();
}

async function main() {
  let targets = loadTargets();
  const limit = Number(arg("limit") || "0");
  const onlyView = arg("view-id");
  const onlyRera = arg("rera");
  if (onlyView) targets = targets.filter((p) => String(p.viewId) === String(onlyView));
  if (onlyRera) targets = targets.filter((p) => p.rera === onlyRera);
  if (limit) targets = targets.slice(0, limit);

  const progress = loadDetailsProgress();
  if (process.argv.includes("--reset-pilot") && process.argv.includes("--pilot")) {
    resetProgressForViews(
      progress,
      targets.map((t) => t.viewId),
    );
    saveDetailsProgress(progress);
    console.log("reset pilot progress for", targets.length, "viewIds");
  }
  if (process.argv.includes("--retry-wave2")) {
    for (const t of targets) delete progress.wave2Done[String(t.viewId)];
    saveDetailsProgress(progress);
    console.log("cleared wave2 progress for", targets.length, "viewIds");
  }
  console.log("targets:", targets.length);
  console.log(
    "progress wave1:",
    Object.keys(progress.wave1Done).length,
    "wave2:",
    Object.keys(progress.wave2Done).length,
    ...(PASS ? [`pass ${PASS}:`, Object.keys(docsDoneMap(progress, PASS)).length] : []),
  );

  const run1 = WAVE === 0 || WAVE === 1;
  const run2 = WAVE === 0 || WAVE === 2;
  const singleSession = run1 && run2;

  if (singleSession) {
    const pending1 = targets.filter((r) => !progress.wave1Done[String(r.viewId)]);
    const pending2 = targets.filter((r) => {
      const id = String(r.viewId);
      return progress.wave1Done[id] && !progress.wave2Done[id];
    });
    const startRows = pending1.length ? pending1 : pending2;
    if (!startRows.length) {
      console.log("nothing pending for wave 1 or 2");
    } else {
      const captchaView = arg("captcha-view-id") || String(startRows[0].viewId);
      const { browser, page } = await openSession(captchaView);
      console.log(`\n=== Maha: APIs + documents per project, ${rateGuard.state.concurrency} parallel ===\n`);
      await runWavePool(page, [...pending2, ...pending1], "pipe", progress);
      await browser.close();
    }
  } else {
    if (run1) {
      console.log("\n=== Wave 1 (Maha): APIs + page snapshot ===\n");
      await runWave1(targets, progress);
    }
    if (run2) {
      console.log(`\n=== Wave 2 (Maha): DMS PDFs${PASS ? ` - pass ${PASS}: ${passName}` : ""} ===\n`);
      await runWave2(targets, progress);
    }
  }

  saveDetailsProgress(progress);
  console.log("\nDone. Progress:", FILES.detailsFetchProgress);
  console.log("Projects under:", path.join(ROOT, "projects-2026"), "(2026 registrations) and", path.join(ROOT, "projects"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
