// Server-side copy: clients/nivasa/rera/{id}/… → clients/nivasa/rera-2026/{id}/…
// for the 117-project scope only. Resumable via lists/portable-documents-blob-2026.json
const fs = require("fs");
const path = require("path");
const { copy, rename } = require("@vercel/blob");

const RERA = path.resolve(__dirname, "..");
const TARGETS = path.join(RERA, "lists", "rera-2026-targets.json");
const MANIFEST = path.join(RERA, "lists", "portable-documents-2026.json");
const SOURCE_INDEX = path.join(RERA, "lists", "portable-documents-blob.json");
const OUT_INDEX = process.env.PORTABLE_BLOB_2026_SHARD
  ? path.join(RERA, process.env.PORTABLE_BLOB_2026_SHARD)
  : path.join(RERA, "lists", "portable-documents-blob-2026.json");
const MAIN_INDEX = path.join(RERA, "lists", "portable-documents-blob-2026.json");
const PREFIX = process.env.RERA_BLOB_PREFIX || "clients/nivasa/rera-2026";

const CONCURRENCY = Number(process.env.COPY_CONCURRENCY || 40);
const MOVE = process.argv.includes("--move");

function parseShard() {
  const idx = process.argv.indexOf("--shard");
  if (idx === -1) return { index: 0, count: 1 };
  const part = String(process.argv[idx + 1] || "0/1");
  const [a, b] = part.split("/").map(Number);
  return { index: a || 0, count: Math.max(1, b || 1) };
}
const ATTEMPTS = 3;
const TOKEN_VARS = ["RERA_DOCS_READ_WRITE_TOKEN", "BLOB_READ_WRITE_TOKEN"];

function loadEnvLocal() {
  const envFile = path.resolve(RERA, ".env.local");
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

function loadToken() {
  loadEnvLocal();
  for (const name of TOKEN_VARS) {
    if (process.env[name]) return { name, value: process.env[name] };
  }
  const envFile = path.resolve(RERA, ".env.local");
  if (!fs.existsSync(envFile)) return { name: "", value: "" };
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  for (const name of TOKEN_VARS) {
    for (const line of lines) {
      const match = new RegExp(`^${name}=(.*)$`).exec(line.trim());
      if (match && match[1].trim()) return { name, value: match[1].trim().replace(/^["']|["']$/g, "") };
    }
  }
  return { name: "", value: "" };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function saveOutIndex(out) {
  out.updatedAt = new Date().toISOString();
  const tmp = `${OUT_INDEX}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out));
  try {
    fs.unlinkSync(OUT_INDEX);
  } catch {
    /* first write */
  }
  fs.renameSync(tmp, OUT_INDEX);
}

async function main() {
  const { name: tokenVar, value: token } = loadToken();
  if (!token || token.startsWith("provided-when")) {
    console.error("Set RERA_DOCS_READ_WRITE_TOKEN in bengaluru/.env.local");
    process.exit(1);
  }
  const shard = parseShard();
  const mode = MOVE ? "move (rename)" : "copy";
  console.log(`${mode} to ${PREFIX}/ using ${tokenVar} · concurrency ${CONCURRENCY} · shard ${shard.index}/${shard.count}`);

  const scopeIds = new Set(
    (loadJson(TARGETS, { targets: [] }).targets || [])
      .map((row) => String(row.projectId))
      .filter((id) => Number(id) % shard.count === shard.index)
  );
  const manifest = loadJson(MANIFEST, { selections: [] });
  const source = loadJson(SOURCE_INDEX, { files: {} });
  let out = loadJson(OUT_INDEX, { updatedAt: "", files: {} });
  const mainDone = loadJson(MAIN_INDEX, { files: {} }).files || {};
  for (const [key, entry] of Object.entries(mainDone)) {
    if (entry?.url && !out.files[key]?.url) out.files[key] = entry;
  }

  const queue = [];
  for (const sel of manifest.selections || []) {
    const id = String(sel.projectId || "");
    if (!scopeIds.has(id)) continue;
    const key = `${id}:${sel.kind}`;
    const src = source.files[key];
    if (!src?.url) continue;
    if (out.files[key]?.url) continue;
    const fromPath = `clients/nivasa/rera/${id}/${sel.kind}.pdf`;
    queue.push({
      key,
      fromUrl: src.url,
      fromPath,
      toPath: `${PREFIX}/${id}/${sel.kind}.pdf`,
      bytes: sel.bytes || src.bytes || 0,
      file: sel.file,
      localPath: sel.localPath,
      group: sel.group || "",
    });
  }

  const totalBytes = queue.reduce((sum, row) => sum + row.bytes, 0);
  const queued = queue.length;
  console.log(
    `${queued} blobs to ${MOVE ? "move" : "copy"} for ${scopeIds.size} projects (${(totalBytes / 1073741824).toFixed(2)} GB${MOVE ? ", no duplicate storage" : " duplicate storage"}).`
  );

  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag === -1 ? Infinity : Number(process.argv[limitFlag + 1] || 5);
  const work = queue.slice(0, limit === Infinity ? undefined : limit);

  let completed = 0;
  let failed = 0;
  const started = Date.now();

  const transferOne = async (row) => {
    const opts = {
      access: "public",
      addRandomSuffix: false,
      contentType: "application/pdf",
      token,
    };
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const blob = MOVE
          ? await rename(row.fromPath, row.toPath, opts)
          : await copy(row.fromPath, row.toPath, opts);
        out.files[row.key] = {
          url: blob.url,
          bytes: row.bytes,
          file: row.file,
          localPath: row.localPath,
          group: row.group,
          copiedFrom: row.fromUrl,
          mode: MOVE ? "move" : "copy",
        };
        completed += 1;
        if (completed % 50 === 0) {
          const rate = completed / Math.max((Date.now() - started) / 1000, 1);
          console.log(
            `${completed}/${work.length} ${MOVE ? "moved" : "copied"} · ${rate.toFixed(1)}/s · ~${Math.round((work.length - completed) / Math.max(rate, 0.1) / 60)} min left`
          );
          saveOutIndex(out);
        }
        return;
      } catch (error) {
        if (attempt === ATTEMPTS) {
          failed += 1;
          console.error(`failed ${row.toPath}: ${error.message}`);
          return;
        }
        await wait(attempt * 800);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, Math.max(1, work.length)) }, async () => {
      while (work.length) {
        const next = work.shift();
        if (next) await transferOne(next);
      }
    })
  );

  saveOutIndex(out);
  console.log(
    JSON.stringify(
      {
        copied: completed,
        failed,
        prefix: PREFIX,
        index: OUT_INDEX,
        minutes: Math.round((Date.now() - started) / 60000),
        browsePrefix: `${PREFIX}/`,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
