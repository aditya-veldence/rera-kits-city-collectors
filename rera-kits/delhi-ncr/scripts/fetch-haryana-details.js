/**
 * HARERA Gurugram — wave 1 HTML, wave 2 uploaded PDFs from Form A preview.
 */
const fs = require("fs");
const path = require("path");
const { ensureRegionDirs, filesForRegion, projectDir, resolveApprovedList } = require("./lib/ncr-paths");
const { parseUploadedDocuments } = require("./lib/parse-haryana-form-a");
const { classifyDocument, ensureDocFolders, safeFile } = require("./lib/ncr-doc-folders");

const REGION = "haryana";
process.env.NCR_REGION = REGION;
const { FILES } = filesForRegion(REGION);

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36";
const WAVE = Number(
  process.argv.find((a) => a.startsWith("--wave="))?.split("=")[1] || process.env.WAVE || "1",
);
const DELAY_MS = Number(process.env.NCR_FETCH_DELAY_MS || (WAVE > 1 ? 120 : 400));
const PILOT = Number(process.argv.find((a) => a.startsWith("--pilot="))?.split("=")[1] || "0");
const ONLY = (process.argv.find((a) => a.startsWith("--only="))?.split("=")[1] || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadProgress() {
  if (!fs.existsSync(FILES.fetchProgress)) return { done: {} };
  return JSON.parse(fs.readFileSync(FILES.fetchProgress, "utf8"));
}

function saveProgress(p) {
  fs.writeFileSync(FILES.fetchProgress, JSON.stringify(p, null, 2));
}

async function fetchHtml(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function downloadFile(url, dest, referer) {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/pdf,*/*", Referer: referer || url },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 300) throw new Error("file too small");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return buf.length;
}

function extFromUrl(url, contentGuess = "pdf") {
  const m = url.match(/\.(pdf|jpg|jpeg|png)(\?|$)/i);
  return m ? m[1].toLowerCase() : contentGuess;
}

function writeDocumentsMd(dir, saved) {
  const lines = ["# HARERA documents", "", "| Folder | File | Label | Bytes |", "|---|---|---|---:|"];
  for (const s of saved) {
    lines.push(`| ${s.folder} | ${path.basename(s.path)} | ${s.label.replace(/\|/g, "/")} | ${s.bytes || ""} |`);
  }
  fs.writeFileSync(path.join(dir, "extract", "documents.md"), lines.join("\n") + "\n");
}

async function wave1(row, dir) {
  ensureDocFolders(dir);
  const extract = path.join(dir, "extract");
  fs.mkdirSync(extract, { recursive: true });
  const detailHtml = await fetchHtml(row.detailUrl);
  fs.writeFileSync(path.join(extract, "project-details.html"), detailHtml, "utf8");
  let formHtml = "";
  if (row.formAUrl) {
    formHtml = await fetchHtml(row.formAUrl);
    fs.writeFileSync(path.join(extract, "form-a-preview.html"), formHtml, "utf8");
  }
  const details = {
    fetchedAt: new Date().toISOString(),
    reraProjectId: row.reraProjectId,
    registrationCertificate: row.registrationCertificate,
    project: row.project,
    promoter: row.promoter,
    location: row.location,
    validUpto: row.validUpto,
    detailUrl: row.detailUrl,
    formAUrl: row.formAUrl,
  };
  fs.writeFileSync(path.join(extract, "details.json"), JSON.stringify(details, null, 2));
  return formHtml || detailHtml;
}

async function wave2(row, dir, html) {
  ensureDocFolders(dir);
  const docs = parseUploadedDocuments(html);
  const manifest = [];
  const saved = [];
  const referer = row.formAUrl || row.detailUrl;
  for (const doc of docs) {
    const folder = classifyDocument({ label: doc.label });
    const ext = extFromUrl(doc.downloadUrl);
    const fname = `${String(doc.sr).padStart(2, "0")}-${safeFile(doc.label)}.${ext}`;
    const dest = path.join(dir, folder, fname);
    let status = { label: doc.label, downloadUrl: doc.downloadUrl, folder, path: dest };
    try {
      status.bytes = await downloadFile(doc.downloadUrl, dest, referer);
      saved.push(status);
    } catch (e) {
      status.error = e.message;
    }
    manifest.push(status);
    await sleep(DELAY_MS);
  }
  fs.writeFileSync(path.join(dir, "extract", "uploaded-documents.json"), JSON.stringify(manifest, null, 2));
  writeDocumentsMd(dir, saved.filter((s) => s.bytes));
  return { docs: docs.length, saved: saved.length };
}

async function main() {
  ensureRegionDirs(REGION);
  const targetList = resolveApprovedList(REGION);
  if (!fs.existsSync(targetList)) {
    console.error(`Missing ${targetList}`);
    process.exit(1);
  }
  let queue = JSON.parse(fs.readFileSync(targetList, "utf8")).projects || [];
  if (ONLY.length) {
    const want = new Set(ONLY);
    queue = queue.filter(
      (p) => want.has(String(p.projectId)) || want.has(String(p.reraProjectId)) || want.has(String(p.project)),
    );
  }
  if (PILOT > 0) queue = queue.slice(0, PILOT);
  const progress = loadProgress();

  for (const row of queue) {
    const key = String(row.projectId);
    const dir = projectDir({ ...row, region: REGION }, row.projectId, REGION);
    const w1Done = progress.done[key]?.wave1;
    const w2Done = progress.done[key]?.wave2;
    if (WAVE === 1 && w1Done) {
      console.log(`skip w1 ${row.project}`);
      continue;
    }
    if (WAVE === 2 && w2Done) {
      console.log(`skip w2 ${row.project}`);
      continue;
    }
    try {
      let formHtml = "";
      if (WAVE === 1 || !w1Done) {
        formHtml = await wave1(row, dir);
        progress.done[key] = { ...(progress.done[key] || {}), wave1: new Date().toISOString() };
        console.log(`[wave1] ${row.project}`);
        await sleep(DELAY_MS);
      } else {
        const p = path.join(dir, "extract", "form-a-preview.html");
        if (fs.existsSync(p)) formHtml = fs.readFileSync(p, "utf8");
        else formHtml = await fetchHtml(row.formAUrl);
      }
      if (WAVE === 2) {
        const stats = await wave2(row, dir, formHtml);
        progress.done[key] = { ...(progress.done[key] || {}), wave2: new Date().toISOString(), ...stats };
        console.log(`[wave2] ${row.project} — ${stats.saved}/${stats.docs} PDFs`);
      }
    } catch (err) {
      console.error(`FAIL ${row.project}:`, err.message);
      progress.done[key] = { ...(progress.done[key] || {}), error: err.message };
    }
    saveProgress(progress);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});