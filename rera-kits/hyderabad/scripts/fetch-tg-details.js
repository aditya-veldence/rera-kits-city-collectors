// Wave 1: PrintPreview HTML → extract/ | Wave 2: GetUserDocumentFileContent PDFs
const fs = require("fs");
const path = require("path");
const { FILES, DATA_ROOT, PROJECTS_2026, ensureDataDirs } = require("./lib/tg-paths");
const { parsePrintPreviewHtml } = require("./lib/parse-tg-print-preview");
const { compareListingToPreview, htmlProjectName, blankIfUnknownRera } = require("./lib/tg-identity");
const { classifyDocument, ensureDocFolders } = require("./lib/tg-doc-folders");
const { projectFolderAbs } = require("./lib/tg-project-folder");

const { fetchPrintPreviewHtml, closeBrowserSession } = require("./lib/tg-print-preview-fetch");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const WAVE = Number(process.env.WAVE || process.argv.find((a) => a.startsWith("--wave="))?.split("=")[1] || 1);
const TARGET_LIST = process.env.TG_TARGET_LIST
  ? path.isAbsolute(process.env.TG_TARGET_LIST)
    ? process.env.TG_TARGET_LIST
    : path.join(DATA_ROOT, process.env.TG_TARGET_LIST)
  : fs.existsSync(FILES.approved2026)
    ? FILES.approved2026
    : FILES.listings;
const PROGRESS = process.env.TG_FETCH_PROGRESS
  ? path.isAbsolute(process.env.TG_FETCH_PROGRESS)
    ? process.env.TG_FETCH_PROGRESS
    : path.join(DATA_ROOT, "lists", process.env.TG_FETCH_PROGRESS)
  : path.join(DATA_ROOT, "lists", "tg-details-fetch-progress.json");
const DELAY_MS = Number(process.env.TG_FETCH_DELAY_MS || (WAVE > 1 ? 80 : 350));
const PROJECT_CONCURRENCY = Number(process.env.PROJECT_CONCURRENCY || (WAVE > 1 ? 2 : 1));
const DOWNLOAD_CONCURRENCY = Number(process.env.DOWNLOAD_CONCURRENCY || 6);
const PILOT = Number(process.argv.find((a) => a.startsWith("--pilot="))?.split("=")[1] || (process.argv.includes("--pilot") ? 5 : 0));
const ONLY_IDS = (process.argv.find((a) => a.startsWith("--only="))?.split("=")[1] || process.env.TG_ONLY_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const FORCE = process.argv.includes("--force");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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

function loadProgress() {
  if (!fs.existsSync(PROGRESS)) return { wave1Done: [], wave2Done: [], failed: [] };
  return JSON.parse(fs.readFileSync(PROGRESS, "utf8"));
}

function saveProgress(p) {
  fs.mkdirSync(path.dirname(PROGRESS), { recursive: true });
  fs.writeFileSync(PROGRESS, JSON.stringify(p, null, 2));
}

function loadTargets() {
  const file = fs.existsSync(TARGET_LIST) ? TARGET_LIST : FILES.listings;
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  let projects = data.projects || [];
  const officialPath = path.join(path.dirname(FILES.listings), "tg-2026-official-rera.json");
  if (fs.existsSync(officialPath)) {
    const official = JSON.parse(fs.readFileSync(officialPath, "utf8"));
    const byId = new Map((official.projects || []).map((p) => [String(p.tgId), p]));
    projects = projects.map((p) => {
      const off = byId.get(String(p.tgId));
      if (!off) return p;
      return {
        ...p,
        officialReraNumber: off.officialReraNumber || "",
        officialRegistrationNo: off.officialRegistrationNo || "",
        officialSourceUrl: off.officialSourceUrl || "",
      };
    });
  }
  if (ONLY_IDS.length) {
    const want = new Set(ONLY_IDS);
    projects = projects.filter((p) => want.has(String(p.tgId)) || want.has(String(p.rera)));
  }
  if (PILOT) projects = projects.slice(0, PILOT);
  return projects;
}

function projectKey(p) {
  return String(p.tgId || p.rera || p.detailUrl);
}

function projectFolder(p) {
  return projectFolderAbs(PROJECTS_2026, { ...p, tgId: projectKey(p) });
}

async function fetchDetailHtml(project) {
  return fetchPrintPreviewHtml(project);
}

async function downloadDoc(doc, cookie, referer, dest) {
  const res = await fetch(doc.downloadUrl, {
    headers: { "User-Agent": UA, Cookie: cookie, Referer: referer },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 400) throw new Error("file too small");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return buf.length;
}

function writeDocumentsMd(folder, documents, saved) {
  const lines = ["# TG-RERA documents", "", "| Folder | File | Label | Status |", "|---|---|---|---|"];
  const byUrl = new Map(saved.map((s) => [s.downloadUrl, s]));
  for (const doc of documents) {
    const row = byUrl.get(doc.downloadUrl);
    const status = row?.path ? "saved" : row?.error ? `failed: ${row.error}` : "pending";
    const file = row?.path ? path.basename(row.path) : safeFile(doc.label) + ".pdf";
    const folderName = row?.folder || classifyDocument({ label: doc.label });
    lines.push(`| ${folderName} | ${file} | ${doc.label.replace(/\|/g, "/")} | ${status} |`);
  }
  fs.writeFileSync(path.join(folder, "extract", "documents.md"), lines.join("\n") + "\n");
}

async function wave1(project) {
  if (!project.detailUrl) throw new Error("missing detailUrl");
  const folder = projectFolder(project);
  const extract = path.join(folder, "extract");
  fs.mkdirSync(extract, { recursive: true });
  const { html, cookies } = await fetchDetailHtml(project);
  const parsed = parsePrintPreviewHtml(html, { detailUrl: project.detailUrl });
  const identity = compareListingToPreview(project, {
    ...parsed,
    legalProjectName: parsed.legalProjectName || htmlProjectName(parsed.fields),
  });
  if (!identity.ok) {
    fs.writeFileSync(
      path.join(extract, "identity-conflict.json"),
      JSON.stringify(
        {
          at: new Date().toISOString(),
          tgId: project.tgId,
          listingProject: project.project,
          listingPromoter: project.promoter,
          listingProjectId: project.projectId,
          previewProjectName: identity.previewName,
          previewProjectId: parsed.projectId,
          reasons: identity.reasons,
        },
        null,
        2,
      ),
    );
    throw new Error(`identity_conflict: ${identity.reasons.join("; ")}`);
  }
  fs.writeFileSync(path.join(extract, "project-details.html"), html);
  fs.writeFileSync(path.join(extract, "session-cookie.txt"), cookies || "");
  const details = {
    fetchedAt: new Date().toISOString(),
    wave: 1,
    tgId: project.tgId,
    project: project.project,
    promoter: project.promoter,
    legalProjectName: parsed.legalProjectName || project.project,
    legalPromoterName: project.promoter,
    districtLabel: project.districtLabel,
    listingUrl: project.detailUrl,
    officialSourceUrl: project.detailUrl,
    rera: blankIfUnknownRera(parsed.rera),
    officialReraNumber: blankIfUnknownRera(parsed.rera),
    projectId: parsed.projectId || project.projectId,
    approvedOn: project.approvedOn || "",
    approvedOnDisplay: parsed.approvedOnDisplay || "",
    identityStatus: "preview-matched",
    documentCount: parsed.documentCount,
    fields: parsed.fields,
    documents: parsed.documents.map((d) => ({ label: d.label, downloadUrl: d.downloadUrl, fileId: d.fileId })),
    storageRoot: DATA_ROOT,
  };
  fs.writeFileSync(path.join(extract, "details.json"), JSON.stringify(details, null, 2));
  const conflictPath = path.join(extract, "identity-conflict.json");
  if (fs.existsSync(conflictPath)) fs.unlinkSync(conflictPath);
  writeDocumentsMd(folder, parsed.documents, []);
  ensureDocFolders(folder);
  return { parsed, cookies, folder };
}

async function wave2(project) {
  const folder = projectFolder(project);
  const extract = path.join(folder, "extract");
  let parsed;
  let cookies;
  const detailsPath = path.join(extract, "details.json");
  if (fs.existsSync(detailsPath)) {
    const details = JSON.parse(fs.readFileSync(detailsPath, "utf8"));
    const identity = compareListingToPreview(project, details);
    if (!identity.ok) {
      throw new Error(`identity_conflict: ${identity.reasons.join("; ")}`);
    }
    cookies = fs.existsSync(path.join(extract, "session-cookie.txt"))
      ? fs.readFileSync(path.join(extract, "session-cookie.txt"), "utf8")
      : "";
    parsed = {
      documents: (details.documents || []).map((d) => ({
        ...d,
        downloadUrl: d.downloadUrl,
        label: d.label,
      })),
    };
  }
  if (!parsed?.documents?.length) {
    const w1 = await wave1(project);
    parsed = w1.parsed;
    cookies = w1.cookies;
  }
  const referer = project.detailUrl;
  const saved = [];
  let next = 0;
  const docs = parsed.documents;
  await Promise.all(
    Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, docs.length || 1) }, async () => {
      while (true) {
        const i = next++;
        if (i >= docs.length) return;
        const doc = docs[i];
        const folderName = classifyDocument({ label: doc.label, fileName: doc.label });
        const dest = path.join(folder, folderName, safeFile(doc.label) + ".pdf");
        if (fs.existsSync(dest) && fs.statSync(dest).size > 400) {
          saved.push({ ...doc, path: dest, folder: folderName, skipped: true });
          continue;
        }
        try {
          await sleep(DELAY_MS);
          const bytes = await downloadDoc(doc, cookies, referer, dest);
          saved.push({ ...doc, path: dest, folder: folderName, bytes });
        } catch (err) {
          saved.push({ ...doc, error: err.message });
        }
      }
    }),
  );
  writeDocumentsMd(folder, docs, saved);
  fs.writeFileSync(path.join(extract, "downloaded-documents.json"), JSON.stringify({ saved }, null, 2));
  const ok = saved.filter((s) => s.path).length;
  if (ok === 0 && docs.length) throw new Error("no PDFs saved");
  return { saved, folder };
}

async function mapPool(items, concurrency, fn) {
  let i = 0;
  const n = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (true) {
        const idx = i++;
        if (idx >= items.length) return;
        await fn(items[idx], idx);
      }
    }),
  );
}

async function main() {
  ensureDataDirs();
  const targets = loadTargets();
  const progress = loadProgress();
  const doneKey = WAVE === 1 ? "wave1Done" : "wave2Done";
  const done = new Set(progress[doneKey] || []);

  process.stdout.write(
    `TG fetch wave ${WAVE} | targets ${targets.length} | data ${DATA_ROOT} | concurrency ${PROJECT_CONCURRENCY}\n`,
  );

  let pending = targets.filter((p) => FORCE || !done.has(projectKey(p)));
  if (WAVE === 2) {
    const w1 = new Set(progress.wave1Done || []);
    pending = pending.filter((p) => w1.has(projectKey(p)));
    process.stdout.write(`wave 2 | wave1-complete subset ${pending.length}\n`);
  }
  await mapPool(pending, PROJECT_CONCURRENCY, async (project) => {
    const key = projectKey(project);
    try {
      if (WAVE === 1) {
        await wave1(project);
      } else {
        await wave2(project);
      }
      done.add(key);
      progress[doneKey] = [...done];
      saveProgress(progress);
      process.stdout.write(`ok ${key} ${project.project?.slice(0, 40)}\n`);
      await sleep(DELAY_MS);
    } catch (err) {
      progress.failed = progress.failed || [];
      progress.failed.push({ key, project: project.project, wave: WAVE, error: err.message, at: new Date().toISOString() });
      saveProgress(progress);
      process.stdout.write(`FAIL ${key} ${err.message}\n`);
    }
  });

  console.log("wave", WAVE, "done", progress[doneKey].length, "failed", (progress.failed || []).length);
  await closeBrowserSession();
}

main().catch(async (e) => {
  await closeBrowserSession().catch(() => {});
  console.error(e);
  process.exit(1);
});