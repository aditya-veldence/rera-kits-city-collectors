// Upload 2026 scope extract files + delivery manifests to clients/nivasa/rera-2026/.
const fs = require("fs");
const path = require("path");
const { put } = require("@vercel/blob");

const RERA = path.resolve(__dirname, "..");
const TARGETS = path.join(RERA, "lists", "rera-2026-targets.json");
const MANIFEST = path.join(RERA, "lists", "rera-2026-delivery-manifest.json");
const INDEX = path.join(RERA, "lists", "rera-2026-handoff-blob.json");
const PROJECTS_DIR = path.join(RERA, "projects-2026");
const PREFIX = process.env.RERA_BLOB_PREFIX || "clients/nivasa/rera-2026";
const EXTRACT_DIR = process.env.RERA_EXTRACT_BLOB_DIR || "extracts";

const EXTRACT_FILES = ["details.json", "project-details.html", "documents.md"];
const CONCURRENCY = Number(process.env.HANDOFF_CONCURRENCY || 16);
const ATTEMPTS = 3;
const TOKEN_VARS = ["RERA_DOCS_READ_WRITE_TOKEN", "BLOB_READ_WRITE_TOKEN"];

const CONTENT_TYPES = {
  "details.json": "application/json",
  "project-details.html": "text/html; charset=utf-8",
  "documents.md": "text/markdown; charset=utf-8",
  "rera-2026-delivery-manifest.json": "application/json",
  "completed-delivery-manifest.json": "application/json",
  "rera-2026-targets.json": "application/json",
};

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
  return { name: "", value: "" };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadIndex() {
  try {
    if (!fs.existsSync(INDEX)) return { updatedAt: "", files: {} };
    return JSON.parse(fs.readFileSync(INDEX, "utf8"));
  } catch {
    return { updatedAt: "", files: {} };
  }
}

function findProjectFolder(projectId) {
  const prefix = `${projectId}-`;
  return fs.readdirSync(PROJECTS_DIR).find((name) => name.startsWith(prefix)) || "";
}

function buildQueue() {
  const scope = JSON.parse(fs.readFileSync(TARGETS, "utf8"));
  const queue = [];

  for (const target of scope.targets) {
    const folderSlug = findProjectFolder(target.projectId);
    if (!folderSlug) continue;
    const extractRoot = path.join(PROJECTS_DIR, folderSlug, "extract");
    for (const name of EXTRACT_FILES) {
      const absolute = path.join(extractRoot, name);
      if (!fs.existsSync(absolute)) continue;
      const pathname = `${PREFIX}/${target.projectId}/${EXTRACT_DIR}/${name}`;
      queue.push({
        key: `${target.projectId}:${EXTRACT_DIR}/${name}`,
        absolute,
        pathname,
        bytes: fs.statSync(absolute).size,
        contentType: CONTENT_TYPES[name] || "application/octet-stream",
      });
    }
  }

  const manifestFiles = [
    { absolute: MANIFEST, pathname: `${PREFIX}/completed-delivery-manifest.json` },
    { absolute: MANIFEST, pathname: `${PREFIX}/manifests/rera-2026-delivery-manifest.json` },
    { absolute: TARGETS, pathname: `${PREFIX}/manifests/rera-2026-targets.json` },
  ];
  for (const item of manifestFiles) {
    if (!fs.existsSync(item.absolute)) continue;
    queue.push({
      key: item.pathname,
      absolute: item.absolute,
      pathname: item.pathname,
      bytes: fs.statSync(item.absolute).size,
      contentType: CONTENT_TYPES[path.basename(item.pathname)] || "application/json",
    });
  }

  return queue;
}

async function main() {
  const { name: tokenVar, value: token } = loadToken();
  if (!token || token.startsWith("provided-when")) {
    console.error("Set RERA_DOCS_READ_WRITE_TOKEN in bengaluru/.env.local");
    process.exit(1);
  }
  console.log(`Authenticating with ${tokenVar}.`);

  if (!fs.existsSync(MANIFEST)) {
    console.error("Run node scripts/build-rera-2026-delivery-manifest.js first.");
    process.exit(1);
  }

  const index = loadIndex();
  const save = () => {
    index.updatedAt = new Date().toISOString();
    const tmp = `${INDEX}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(index));
    try {
      fs.unlinkSync(INDEX);
    } catch {
      /* first write */
    }
    fs.renameSync(tmp, INDEX);
  };

  const forceRefresh = new Set(
    String(process.env.RERA_HANDOFF_REFRESH_IDS || process.env.RERA_ONLY_PROJECT_IDS || "")
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(String),
  );
  const queue = buildQueue().filter((item) => {
    if (!index.files[item.key]?.url) return true;
    if (/completed-delivery-manifest\.json|manifests\/rera-2026-/.test(item.pathname || item.key)) return true;
    if (!forceRefresh.size) return false;
    const id = String(item.key).split(":")[0];
    return forceRefresh.has(id);
  });
  const totalBytes = queue.reduce((sum, item) => sum + item.bytes, 0);
  const queued = queue.length;
  console.log(`${queued} handoff files to upload (${(totalBytes / 1048576).toFixed(2)} MB).`);

  let completed = 0;
  let failed = 0;
  const started = Date.now();

  const uploadOne = async (item) => {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const body = fs.readFileSync(item.absolute);
        const blob = await put(item.pathname, body, {
          access: "public",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: item.contentType,
          token,
        });
        index.files[item.key] = {
          url: blob.url,
          bytes: item.bytes,
          pathname: item.pathname,
          localPath: path.relative(RERA, item.absolute).replace(/\\/g, "/"),
        };
        completed += 1;
        if (completed % 50 === 0) {
          console.log(`${completed}/${queued} uploaded`);
          save();
        }
        return;
      } catch (error) {
        if (attempt === ATTEMPTS) {
          failed += 1;
          console.error(`failed ${item.pathname}: ${error.message}`);
          return;
        }
        await wait(attempt * 1500);
      }
    }
  };

  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const next = queue.shift();
      if (next) await uploadOne(next);
    }
  });
  await Promise.all(workers);

  save();
  console.log(
    JSON.stringify(
      {
        uploaded: completed,
        failed,
        totalHosted: Object.keys(index.files).length,
        seconds: Math.round((Date.now() - started) / 1000),
        index: INDEX,
        manifestUrlPath: `${PREFIX}/completed-delivery-manifest.json`,
      },
      null,
      2,
    ),
  );
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
