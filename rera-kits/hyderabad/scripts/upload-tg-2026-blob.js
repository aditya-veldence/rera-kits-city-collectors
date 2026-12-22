// Upload TG-RERA 2026 extracts (+ optional PDFs) to Vercel Blob for client-workspace / Nivasa.
const fs = require("fs");
const path = require("path");
const { put, del } = require("@vercel/blob");
const { FILES, PROJECTS_2026, ensureDataDirs } = require("./lib/tg-paths");
const { isMonthFolderName } = require("./lib/tg-project-folder");

const LISTS = path.dirname(FILES.listings);
const LIST_JSON = path.join(LISTS, "tg-2026-project-list.json");
const INDEX_PATH = path.join(LISTS, "tg-2026-blob-index.json");
const UPLOAD_REPORT_PATH = path.join(LISTS, "tg-2026-last-upload-report.json");
const PREFIX = process.env.TG_BLOB_PREFIX || "clients/nivasa/tg-rera-2026";
// RERA docs store first (same as Bengaluru handoff); fallback to default project Blob token.
const TOKEN_VARS = ["RERA_DOCS_READ_WRITE_TOKEN", "TG_BLOB_READ_WRITE_TOKEN", "BLOB_READ_WRITE_TOKEN"];
const CONCURRENCY = Number(process.env.TG_BLOB_CONCURRENCY || 12);
const ATTEMPTS = 3;
const WITH_PDFS = process.argv.includes("--pdfs");
const INCREMENTAL = process.argv.includes("--incremental");
const EXTRACT_NAMES = ["details.json", "project-details.html", "documents.md", "downloaded-documents.json"];

function loadEnv() {
  const roots = [
    path.join(__dirname, ".."),
    path.resolve(__dirname, "..", "..", "..", "apps", "client-workspace"),
    path.resolve(__dirname, "..", "..", "..", "rera-kits", "bengaluru"),
  ];
  for (const root of roots) {
    const envFile = path.join(root, ".env.local");
    if (!fs.existsSync(envFile)) continue;
    for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
      const eq = trimmed.indexOf("=");
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

function token() {
  loadEnv();
  for (const name of TOKEN_VARS) {
    if (process.env[name]) return { name, value: process.env[name] };
  }
  return { name: "", value: "" };
}

function walkProjects(cb) {
  if (!fs.existsSync(PROJECTS_2026)) return;

  function visit(dir, month) {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (!fs.statSync(full).isDirectory()) continue;
      const detailsPath = path.join(full, "extract", "details.json");
      if (fs.existsSync(detailsPath)) {
        let tgId = name.split("-")[0];
        try {
          tgId = String(JSON.parse(fs.readFileSync(detailsPath, "utf8")).tgId || tgId);
        } catch {
          /* keep slug id */
        }
        cb({ tgId, slug: name, projectDir: full, month });
        continue;
      }
      visit(full, month);
    }
  }

  for (const name of fs.readdirSync(PROJECTS_2026)) {
    const top = path.join(PROJECTS_2026, name);
    if (!fs.statSync(top).isDirectory()) continue;
    if (isMonthFolderName(name)) {
      visit(top, name);
    } else if (name === "2026") {
      for (const legacyMonth of fs.readdirSync(top)) {
        const monthDir = path.join(top, legacyMonth);
        if (fs.statSync(monthDir).isDirectory()) visit(monthDir, legacyMonth);
      }
    }
  }
}

function buildQueue() {
  const queue = [];
  const manifestFiles = [
    { abs: LIST_JSON, pathname: `${PREFIX}/tg-2026-project-list.json` },
    { abs: path.join(LISTS, "projects-2026-index.json"), pathname: `${PREFIX}/projects-2026-index.json` },
    { abs: path.join(LISTS, "TG-2026-BY-APPROVED-DATE.md"), pathname: `${PREFIX}/TG-2026-BY-APPROVED-DATE.md` },
    { abs: path.join(LISTS, "tg-2026-official-rera.json"), pathname: `${PREFIX}/tg-2026-official-rera.json` },
  ];
  for (const m of manifestFiles) {
    if (!fs.existsSync(m.abs)) continue;
    queue.push({
      key: m.pathname,
      absolute: m.abs,
      pathname: m.pathname,
      bytes: fs.statSync(m.abs).size,
      contentType: m.pathname.endsWith(".md") ? "text/markdown; charset=utf-8" : "application/json",
    });
  }

  walkProjects(({ tgId, slug, projectDir, month }) => {
    const base = `${PREFIX}/${tgId}`;
    for (const name of EXTRACT_NAMES) {
      const absolute = path.join(projectDir, "extract", name);
      if (!fs.existsSync(absolute)) continue;
      queue.push({
        key: `${tgId}:extract/${name}`,
        absolute,
        pathname: `${base}/extract/${name}`,
        bytes: fs.statSync(absolute).size,
        contentType: name.endsWith(".html")
          ? "text/html; charset=utf-8"
          : name.endsWith(".md")
            ? "text/markdown; charset=utf-8"
            : "application/json",
      });
    }
    if (!WITH_PDFS) return;
    for (const sub of fs.readdirSync(projectDir)) {
      const subPath = path.join(projectDir, sub);
      if (!fs.statSync(subPath).isDirectory() || sub === "extract") continue;
      for (const file of fs.readdirSync(subPath)) {
        if (!file.toLowerCase().endsWith(".pdf")) continue;
        const absolute = path.join(subPath, file);
        queue.push({
          key: `${tgId}:pdf/${sub}/${file}`,
          absolute,
          pathname: `${base}/${sub}/${file}`,
          bytes: fs.statSync(absolute).size,
          contentType: "application/pdf",
        });
      }
    }
    void month;
    void slug;
  });
  return queue;
}

async function main() {
  ensureDataDirs();
  const { name: tokenVar, value: blobToken } = token();
  if (!blobToken) {
    console.error("Set BLOB_READ_WRITE_TOKEN (or TG_BLOB_READ_WRITE_TOKEN) in apps/client-workspace/.env.local");
    process.exit(1);
  }
  console.log(`Auth: ${tokenVar} · prefix ${PREFIX} · pdfs ${WITH_PDFS}`);

  const index = fs.existsSync(INDEX_PATH)
    ? JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"))
  : { files: {} };
  let queue = buildQueue();
  let skipped = 0;
  if (INCREMENTAL) {
    const prior = index.files || {};
    queue = queue.filter((item) => {
      const hit = prior[item.key];
      if (hit && hit.bytes === item.bytes && hit.url) {
        skipped++;
        return false;
      }
      return true;
    });
  }
  const totalBytes = queue.reduce((s, i) => s + i.bytes, 0);
  console.log(
    `${queue.length} to upload (${(totalBytes / 1048576).toFixed(1)} MB)${INCREMENTAL ? ` · ${skipped} unchanged skipped` : ""}`,
  );

  let done = 0;
  let failed = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function uploadOne(item) {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const body = fs.readFileSync(item.absolute);
        const blob = await put(item.pathname, body, {
          access: "public",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: item.contentType,
          token: blobToken,
        });
        index.files[item.key] = {
          url: blob.url,
          pathname: item.pathname,
          bytes: item.bytes,
        };
        done++;
        if (done % 40 === 0) {
          fs.writeFileSync(INDEX_PATH, JSON.stringify({ ...index, updatedAt: new Date().toISOString() }, null, 2));
          console.log(`${done}/${queue.length}`);
        }
        return;
      } catch (err) {
        if (attempt === ATTEMPTS) {
          failed++;
          console.error("FAIL", item.pathname, err.message);
          return;
        }
        await wait(attempt * 1200);
      }
    }
  }

  const q = [...queue];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (q.length) {
        const item = q.shift();
        if (item) await uploadOne(item);
      }
    }),
  );

  if (WITH_PDFS) {
    const localPdfKeys = new Set();
    const localIds = new Set();
    walkProjects(({ tgId, projectDir }) => {
      localIds.add(String(tgId));
      for (const sub of fs.readdirSync(projectDir)) {
        const subPath = path.join(projectDir, sub);
        if (!fs.statSync(subPath).isDirectory() || sub === "extract") continue;
        for (const file of fs.readdirSync(subPath)) {
          if (!file.toLowerCase().endsWith(".pdf")) continue;
          localPdfKeys.add(`${tgId}:pdf/${sub}/${file}`);
        }
      }
    });
    const stale = Object.keys(index.files || {}).filter((key) => {
      const id = key.split(":")[0];
      return localIds.has(id) && key.includes(":pdf/") && !localPdfKeys.has(key);
    });
    for (const key of stale) {
      const hit = index.files[key];
      try {
        await del(hit.url || hit.pathname, { token: blobToken });
        delete index.files[key];
        console.log("pruned stale blob PDF", key);
      } catch (err) {
        failed++;
        console.error("FAIL prune", key, err.message);
      }
    }
  }

  fs.writeFileSync(
    INDEX_PATH,
    JSON.stringify(
      { updatedAt: new Date().toISOString(), prefix: PREFIX, uploaded: done, skipped, failed, files: index.files },
      null,
      2,
    ),
  );

  const { name: tokenVar2, value: blobToken2 } = token();
  const indexBlobKey = `${PREFIX}/tg-2026-blob-index.json`;
  try {
    const body = fs.readFileSync(INDEX_PATH);
    const blob = await put(indexBlobKey, body, {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      token: blobToken2,
    });
    index.files[indexBlobKey] = { url: blob.url, pathname: indexBlobKey, bytes: body.length };
    fs.writeFileSync(
      INDEX_PATH,
      JSON.stringify(
        { updatedAt: new Date().toISOString(), prefix: PREFIX, uploaded: done, skipped, failed, files: index.files },
        null,
        2,
      ),
    );
    console.log(`Published blob index → ${blob.url} (${tokenVar2})`);
  } catch (err) {
    console.error("WARN: could not upload tg-2026-blob-index.json", err.message);
  }

  const listUrl = index.files[`${PREFIX}/tg-2026-project-list.json`]?.url;
  const indexPublishOk = !!index.files[indexBlobKey]?.url;
  const report = {
    finishedAt: new Date().toISOString(),
    success: failed === 0,
    uploaded: done,
    skipped,
    failed,
    indexPublishOk,
    listUrl: listUrl || null,
    prefix: PREFIX,
  };
  fs.writeFileSync(UPLOAD_REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, index: INDEX_PATH }, null, 2));
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});