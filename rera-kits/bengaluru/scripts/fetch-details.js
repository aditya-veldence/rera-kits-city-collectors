const fs = require("fs");
const path = require("path");
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
const { parseReraHtml } = require("./parse-rera-html");
const { loadPhaseListTargets, gradeRank, gradeMatches } = require("./load-phase-list");

const ROOT = path.join(__dirname, "..");
const PROJECTS = path.join(ROOT, process.env.RERA_PROJECTS_DIR || "projects");
const UPCOMING = path.join(ROOT, "lists", "upcoming.json");
const PROGRESS = path.join(
  ROOT,
  process.env.RERA_FETCH_PROGRESS || "lists/phase-list-full-fetch-progress.json"
);
const INDEX = path.join(ROOT, "lists", "details-index.jsonl");
const WAVE = Number((isMainThread ? process.env.WAVE : (workerData && workerData.wave)) || 1);
const GRADE = String((isMainThread ? process.env.GRADE : "") || "").trim();
const WAVE_TIMEOUT_MS = { 1: 90_000, 2: 360_000, 3: 1_800_000 };
const PROJECT_TIMEOUT_MS = Number(process.env.PROJECT_TIMEOUT_MS || WAVE_TIMEOUT_MS[WAVE] || 90_000);
const FETCH_TIMEOUT_MS = Number(process.env.FETCH_TIMEOUT_MS || (WAVE > 1 ? 20000 : 45000));
const DELAY_MS = WAVE === 1 ? 400 : 150;
const PROJECT_CONCURRENCY = Number(process.env.PROJECT_CONCURRENCY || (WAVE > 1 ? 3 : 1));
const DOWNLOAD_CONCURRENCY = Number(
  (isMainThread ? process.env.DOWNLOAD_CONCURRENCY : workerData && workerData.downloadConcurrency) ||
    (WAVE > 1 ? 8 : 1)
);
const DOWNLOAD_DOCS = WAVE > 1;
const DOC_FOLDERS = [
  "brochure",
  "floor-plans",
  "maps",
  "certificates",
  "legal",
  "escrow",
  "financial",
  "litigation",
  "nocs",
  "promoter",
  "other",
];
const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(...parts) {
  process.stdout.write(parts.join(" ") + "\n");
}

async function mapPool(items, concurrency, fn) {
  if (!items.length) return;
  let next = 0;
  const n = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (true) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        await fn(items[index], index);
      }
    })
  );
}

function slug(project, id) {
  const name = String(project || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return `${id}-${name || "project"}`;
}

function safeFile(name) {
  return String(name || "file.pdf")
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function emptyProgress() {
  return { wave1Done: [], wave2Done: [], wave3Done: [], failed: [] };
}

function loadProgress() {
  if (!fs.existsSync(PROGRESS)) return emptyProgress();
  const raw = JSON.parse(fs.readFileSync(PROGRESS, "utf8"));
  if (raw.wave1Done || raw.wave2Done) {
    return {
      wave1Done: (raw.wave1Done || []).map(String),
      wave2Done: (raw.wave2Done || []).map(String),
      wave3Done: (raw.wave3Done || []).map(String),
      failed: raw.failed || [],
    };
  }
  return {
    wave1Done: (raw.done || []).map(String),
    wave2Done: (raw.done || []).map(String),
    wave3Done: [],
    failed: raw.failed || [],
  };
}

function saveProgress(progress) {
  const body = JSON.stringify(progress, null, 2);
  let lastError;
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      fs.writeFileSync(PROGRESS, body);
      return;
    } catch (error) {
      lastError = error;
      const code = error && error.code;
      if (code !== "UNKNOWN" && code !== "EBUSY" && code !== "EPERM") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150 * attempt);
    }
  }
  throw lastError;
}

async function timedFetch(url, options) {
  const headers = { ...BROWSER_HEADERS, ...(options && options.headers) };
  const timeout = (options && options.timeoutMs) || FETCH_TIMEOUT_MS;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeout);
  try {
    return await Promise.race([
      fetch(url, { ...options, headers, signal: ac.signal }),
      sleep(timeout + 1000).then(() => {
        throw new Error("fetch hung " + timeout + "ms");
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function sessionCookieOnce() {
  const home = await timedFetch("https://rera.karnataka.gov.in/");
  const cookie = home.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  if (!cookie) throw new Error("no session cookie");
  return cookie;
}

async function sessionCookie() {
  let lastError;
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      return await sessionCookieOnce();
    } catch (error) {
      lastError = error;
      const code = error.cause && error.cause.code ? error.cause.code : error.message;
      log("session retry", attempt, code);
      await sleep(Math.min(8000, 1500 * attempt));
    }
  }
  throw lastError;
}

async function waitForSession() {
  const max = Number(process.env.SESSION_ATTEMPTS || 24);
  let lastError;
  for (let attempt = 1; attempt <= max; attempt++) {
    try {
      return await sessionCookieOnce();
    } catch (error) {
      lastError = error;
      const code = error.cause && error.cause.code ? error.cause.code : error.message;
      log("waiting for K-RERA", attempt + "/" + max, code);
      await sleep(5000);
    }
  }
  throw lastError || new Error("K-RERA session failed");
}

async function postDetails(cookie, projectId) {
  const response = await timedFetch("https://rera.karnataka.gov.in/projectDetails", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie,
      Referer: "https://rera.karnataka.gov.in/",
    },
    body: "action=" + encodeURIComponent(projectId),
  });
  return response.text();
}

async function downloadFile(cookie, url, dest) {
  const response = await timedFetch(url, {
    headers: {
      Cookie: cookie,
      Referer: "https://rera.karnataka.gov.in/projectDetails",
    },
  });
  if (!response.ok) throw new Error("download " + response.status);
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length < 500) return false;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return true;
}

function findProjectFolder(project) {
  fs.mkdirSync(PROJECTS, { recursive: true });
  if (!findProjectFolder.cache) {
    findProjectFolder.cache = new Map();
    for (const name of fs.readdirSync(PROJECTS)) {
      const id = String(name).match(/^(\d+)/);
      if (id && !findProjectFolder.cache.has(id[1])) findProjectFolder.cache.set(id[1], name);
    }
  }
  const match = findProjectFolder.cache.get(String(project.projectId));
  if (match) return path.join(PROJECTS, match);
  const created = slug(project.project, project.projectId);
  findProjectFolder.cache.set(String(project.projectId), created);
  return path.join(PROJECTS, created);
}

function destName(doc) {
  const rawExt = path.extname(doc.file || "") || ".pdf";
  const ext = rawExt.slice(0, 6);
  const label = safeFile(String(doc.label || "document").replace(/\.[a-z0-9]{2,5}$/i, ""));
  const file = safeFile(path.basename(doc.file || "document", path.extname(doc.file || "")) || "file");
  const name = label.toLowerCase() === file.toLowerCase() ? file + ext : `${label} -- ${file}${ext}`;
  return name.slice(0, 140);
}

function fileOk(dest) {
  try {
    return fs.statSync(dest).size >= 500;
  } catch {
    return false;
  }
}

function existingNames(folder) {
  const names = new Set();
  for (const sub of DOC_FOLDERS) {
    const dir = path.join(folder, sub);
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of files) names.add(name.toLowerCase());
  }
  return names;
}

function alreadyHaveFile(folder, doc, names) {
  const candidates = [destName(doc), safeFile(doc.file)];
  for (const candidate of candidates) {
    if (names && !names.has(candidate.toLowerCase())) continue;
    for (const sub of [doc.folder, ...DOC_FOLDERS]) {
      const dest = path.join(folder, sub, candidate);
      if (fileOk(dest)) return dest;
    }
  }
  return "";
}

function writeDocumentsIndex(folder, docs, saved) {
  const byHref = new Map(saved.map((doc) => [doc.href, doc]));
  const lines = [
    "# RERA documents",
    "",
    "| Folder | File | Label | Status |",
    "|---|---|---|---|",
  ];
  for (const doc of docs) {
    const savedDoc = byHref.get(doc.href);
    let status = "listed";
    if (doc.placeholder) status = "placeholder";
    else if (savedDoc && savedDoc.error) status = "download failed";
    else if (savedDoc && savedDoc.skipped) status = "already on disk";
    else if (savedDoc && savedDoc.path) status = "saved";
    else if (!doc.placeholder) status = "not downloaded";
    const file = (savedDoc && savedDoc.path ? path.basename(savedDoc.path) : doc.file).replace(/\|/g, "/");
    lines.push(`| ${doc.folder} | ${file} | ${String(doc.label || "").replace(/\|/g, "/")} | ${status} |`);
  }
  fs.writeFileSync(path.join(folder, "extract", "documents.md"), lines.join("\n") + "\n");
}

async function processOne(cookie, project) {
  const html = await postDetails(cookie, project.projectId);
  if (!html.includes("Type of Inventory") && !html.includes("Project Details")) {
    throw new Error("no detail html");
  }
  const parsed = parseReraHtml(html, {
    project: project.project,
    promoter: project.promoter,
    rera: project.rera,
    ack: project.ack,
    projectId: project.projectId,
    district: project.district,
    taluk: project.taluk,
    listType: project.type,
    approvedOn: project.approvedOn,
    completion: project.completion,
    society: project.society || "",
    grade: project.grade || "",
    phase: project.phase || "",
  });
  const folder = findProjectFolder(project);
  fs.mkdirSync(path.join(folder, "extract"), { recursive: true });
  fs.writeFileSync(path.join(folder, "extract", "project-details.html"), html);
  parsed.fetchedAt = new Date().toISOString();
  parsed.fetchWave = WAVE;
  fs.writeFileSync(path.join(folder, "extract", "details.json"), JSON.stringify(parsed, null, 2));

  const savedDocs = [];
  if (DOWNLOAD_DOCS) {
    const names = existingNames(folder);
    const pending = [];
    for (const doc of parsed.documents) {
      if (doc.placeholder) {
        savedDocs.push({ ...doc, path: "", skipped: "placeholder" });
        continue;
      }
      const existing = alreadyHaveFile(folder, doc, names);
      if (existing) {
        savedDocs.push({ ...doc, path: path.relative(ROOT, existing), skipped: true });
        continue;
      }
      pending.push(doc);
    }
    log(
      "docs",
      project.projectId,
      "listed",
      parsed.documents.length,
      "have",
      savedDocs.filter((d) => d.skipped === true).length,
      "need",
      pending.length
    );
    await mapPool(pending, DOWNLOAD_CONCURRENCY, async (doc) => {
      const dest = path.join(folder, doc.folder, destName(doc));
      try {
        const ok = await downloadFile(cookie, doc.href, dest);
        if (ok) {
          savedDocs.push({ ...doc, path: path.relative(ROOT, dest) });
          names.add(path.basename(dest).toLowerCase());
        } else {
          savedDocs.push({ ...doc, path: "", error: true });
        }
      } catch {
        savedDocs.push({ ...doc, path: "", error: true });
      }
    });
  } else {
    for (const doc of parsed.documents) {
      savedDocs.push({
        ...doc,
        path: "",
        skipped: doc.placeholder ? "placeholder" : "wave1-details-only",
      });
    }
  }
  parsed.savedDocuments = savedDocs;
  parsed.fetchedAt = new Date().toISOString();
  fs.writeFileSync(path.join(folder, "extract", "details.json"), JSON.stringify(parsed, null, 2));
  writeDocumentsIndex(folder, parsed.documents, savedDocs);
  fs.appendFileSync(
    INDEX,
    JSON.stringify({
      projectId: project.projectId,
      project: project.project,
      rera: project.rera,
      folder: path.relative(ROOT, folder),
      towers: parsed.towersFiled,
      units: parsed.inventory.reduce((sum, row) => sum + (row.units || 0), 0),
      docs: savedDocs.filter((doc) => doc.path).length,
      escrow: parsed.escrow && parsed.escrow.bankName,
      litigation: parsed.litigation && parsed.litigation.any,
    }) + "\n"
  );
  return parsed;
}

function processOneWithTimeout(cookie, project) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { cookie, project, wave: WAVE, downloadConcurrency: DOWNLOAD_CONCURRENCY },
    });
    let settled = false;
    const timer = setTimeout(() => {
      worker.terminate();
      finish(new Error("timeout after " + PROJECT_TIMEOUT_MS / 1000 + "s"));
    }, PROJECT_TIMEOUT_MS);

    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    }

    worker.on("message", (msg) => {
      if (msg && msg.ok) finish();
      else finish(new Error((msg && msg.error) || "worker failed"));
    });
    worker.on("error", (error) => finish(error));
    worker.on("exit", (code) => {
      if (!settled && code !== 0) finish(new Error("worker exit " + code));
    });
  });
}

function loadFetchTargets(upcoming) {
  const rel = process.env.RERA_TARGET_LIST || "";
  if (!rel) return loadPhaseListTargets(upcoming);
  const file = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const bucket = String(process.env.RERA_TARGET_BUCKET || "").trim();
  let list = Array.isArray(raw) ? raw : raw.targets || [];
  if (bucket) list = list.filter((row) => row.bucket === bucket);
  return list.map((row) => ({
    projectId: row.projectId,
    society: row.society || "",
    project: row.phase || row.project || "",
    phase: row.phase || row.project || "",
    grade: row.grade || "",
    rera: row.rera || "",
    district: row.district || "",
    taluk: row.taluk || "",
  }));
}

function filterOnlyProjectIds(targets) {
  const raw = String(process.env.RERA_ONLY_PROJECT_IDS || "").trim();
  if (!raw) return targets;
  const only = new Set(raw.split(/[\s,]+/).filter(Boolean).map(String));
  return targets.filter((project) => only.has(String(project.projectId || "")));
}

async function main() {
  const upcoming = JSON.parse(fs.readFileSync(UPCOMING, "utf8")).projects;
  let targets = loadFetchTargets(upcoming);
  targets = filterOnlyProjectIds(targets);
  const limit = Number(process.env.LIMIT || 0);
  const REFRESH = process.env.RERA_REFRESH === "1";
  const progress = loadProgress();
  const wave1 = new Set(progress.wave1Done);
  const wave2 = new Set(progress.wave2Done);
  const wave3 = new Set(progress.wave3Done);
  const doneKey = WAVE === 1 ? wave1 : WAVE === 2 ? wave2 : wave3;
  let todo = targets.filter((project) => {
    const id = String(project.projectId || "");
    if (!id) return false;
    if (!REFRESH && doneKey.has(id)) return false;
    if (WAVE === 2 && !REFRESH && !wave1.has(id)) return false;
    if (WAVE === 3 && !REFRESH && (!wave1.has(id) || wave2.has(id))) return false;
    if (!gradeMatches(project.grade)) return false;
    return true;
  });
  todo.sort(
    (a, b) =>
      gradeRank(a.grade) - gradeRank(b.grade) ||
      String(a.society || "").localeCompare(String(b.society || "")) ||
      String(a.project || "").localeCompare(String(b.project || ""))
  );
  if (limit) todo = todo.slice(0, limit);
  const gradeA = todo.filter((project) => gradeRank(project.grade) === 0).length;
  log(
    "wave",
    WAVE,
    GRADE || "all",
    "todo",
    todo.length,
    "of",
    targets.length,
    "grade A first",
    gradeA,
    "timeout",
    PROJECT_TIMEOUT_MS / 1000 + "s",
    "projects",
    PROJECT_CONCURRENCY,
    "downloads",
    DOWNLOAD_CONCURRENCY,
    DOWNLOAD_DOCS ? "docs on" : "details only"
  );
  let cookie = await waitForSession();
  let next = 0;
  let finished = 0;
  const total = todo.length;
  let progressGate = Promise.resolve();

  function updateProgress(mutator) {
    progressGate = progressGate.then(() => {
      mutator();
      saveProgress(progress);
    });
    return progressGate;
  }

  async function runProject(index, project) {
    try {
      if (finished > 0 && finished % (WAVE === 1 ? 40 : 15) === 0) {
        cookie = await waitForSession();
      }
      await processOneWithTimeout(cookie, project);
      const id = String(project.projectId);
      await updateProgress(() => {
        const mark = (list) => {
          if (!list.includes(id)) list.push(id);
        };
        if (WAVE === 1) mark(progress.wave1Done);
        if (WAVE === 2) mark(progress.wave2Done);
        if (WAVE === 3) mark(progress.wave3Done);
        progress.failed = (progress.failed || []).filter((item) => String(item.id) !== id);
      });
      finished += 1;
      log(index + 1 + "/" + total, "ok", project.projectId, project.project);
    } catch (error) {
      await updateProgress(() => {
        progress.failed.push({
          id: String(project.projectId),
          wave: WAVE,
          error: String(error.message || error),
        });
      });
      finished += 1;
      log(index + 1 + "/" + total, "fail", project.projectId, error.message || error);
      try {
        cookie = await waitForSession();
      } catch (cookieError) {
        log("cookie refresh failed", cookieError.message || cookieError);
      }
    }
    await sleep(DELAY_MS);
  }

  const workers = Math.min(PROJECT_CONCURRENCY, Math.max(1, total));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const index = next;
        next += 1;
        if (index >= total) return;
        await runProject(index, todo[index]);
      }
    })
  );
  log(
    "finished wave",
    WAVE,
    "wave1",
    progress.wave1Done.length,
    "wave2",
    progress.wave2Done.length,
    "wave3",
    progress.wave3Done.length,
    "failed",
    (progress.failed || []).length
  );
}

if (isMainThread) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  processOne(workerData.cookie, workerData.project)
    .then(() => parentPort.postMessage({ ok: true }))
    .catch((error) =>
      parentPort.postMessage({ ok: false, error: String(error.message || error) })
    );
}
