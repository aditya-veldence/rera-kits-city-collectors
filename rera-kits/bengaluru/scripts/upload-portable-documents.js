// Uploads the selected document subset to Vercel Blob so the finder works away
// from the machine that holds the 26 GB archive. Resumable: rerun after a
// failure and it skips whatever already landed.
const fs = require("fs");
const path = require("path");
const { put, list } = require("@vercel/blob");

const RERA = path.resolve(__dirname, "..");
const MANIFEST =
  process.env.PORTABLE_MANIFEST || path.join(RERA, "lists", "portable-documents.json");
const UPLOADED = path.join(RERA, "lists", "portable-documents-blob.json");

const CONCURRENCY = 8;
const ATTEMPTS = 3;
// Above this size a single PUT is fragile on a home connection, so the SDK
// splits the file and retries only the failed parts.
const MULTIPART_ABOVE = 8 * 1024 * 1024;

// The RERA archive has its own public Mumbai store, kept apart from the default
// BLOB_* store that holds confidential strategy submissions.
const TOKEN_VARS = ["RERA_DOCS_READ_WRITE_TOKEN", "BLOB_READ_WRITE_TOKEN"];

function loadToken() {
  for (const name of TOKEN_VARS) {
    if (process.env[name]) return { name, value: process.env[name] };
  }
  const envFile = path.resolve(RERA, ".env.local");
  if (!fs.existsSync(envFile)) return { name: "", value: "" };
  const lines = fs.readFileSync(envFile, "utf8").split(/\r?\n/);
  for (const name of TOKEN_VARS) {
    for (const line of lines) {
      const match = new RegExp(`^${name}=(.*)$`).exec(line.trim());
      if (match && match[1].trim()) return { name, value: match[1].trim() };
    }
  }
  return { name: "", value: "" };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function loadDone() {
  try {
    if (!fs.existsSync(UPLOADED)) return { updatedAt: "", files: {} };
    const raw = fs.readFileSync(UPLOADED, "utf8").trim();
    if (!raw) return { updatedAt: "", files: {} };
    const parsed = JSON.parse(raw);
    if (!parsed.files || typeof parsed.files !== "object") return { updatedAt: "", files: {} };
    return parsed;
  } catch {
    return { updatedAt: "", files: {} };
  }
}

function blobKeyFromPathname(pathname) {
  const match = String(pathname || "").match(/^clients\/nivasa\/rera\/(\d+)\/(.+)\.pdf$/i);
  if (!match) return "";
  return `${match[1]}:${match[2]}`;
}

async function rebuildIndexFromBlob(token, manifest, done) {
  const byKey = new Map(manifest.selections.map((selection) => [`${selection.projectId}:${selection.kind}`, selection]));
  let cursor;
  let listed = 0;
  let recovered = 0;
  do {
    const page = await list({
      token,
      prefix: "clients/nivasa/rera/",
      cursor,
      limit: 1000,
    });
    listed += page.blobs.length;
    for (const blob of page.blobs) {
      const key = blobKeyFromPathname(blob.pathname);
      if (!key || (done.files[key] && done.files[key].url)) continue;
      const selection = byKey.get(key);
      done.files[key] = {
        url: blob.url,
        bytes: selection ? selection.bytes : blob.size || 0,
        file: selection ? selection.file : path.basename(blob.pathname),
        localPath: selection ? selection.localPath : "",
        group: selection ? selection.group || "" : "",
      };
      recovered += 1;
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  console.log(`rebuilt blob index from Vercel: listed ${listed}, recovered ${recovered}, hosted ${Object.keys(done.files).length}`);
}

async function main() {
  const { name: tokenVar, value: token } = loadToken();
  if (!token || token.startsWith("provided-when")) {
    console.error("No Blob read-write token found. Create the public Mumbai store with the");
    console.error("RERA_DOCS prefix, then put RERA_DOCS_READ_WRITE_TOKEN in");
    console.error("bengaluru/.env.local before running this.");
    process.exit(1);
  }
  console.log(`Authenticating with ${tokenVar}.`);

  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const done = loadDone();
  const save = () => {
    done.updatedAt = new Date().toISOString();
    const tmp = `${UPLOADED}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(done));
    try {
      fs.unlinkSync(UPLOADED);
    } catch {
      /* first write */
    }
    fs.renameSync(tmp, UPLOADED);
  };

  if (Object.keys(done.files).length === 0) {
    await rebuildIndexFromBlob(token, manifest, done);
    save();
  }

  // `--limit 5` uploads a handful first, so a bad token or store surfaces in
  // seconds rather than part-way through 13 GB.
  const limitFlag = process.argv.indexOf("--limit");
  const limit = limitFlag === -1 ? Infinity : Number(process.argv[limitFlag + 1] || 5);

  const hostedLocalPaths = new Set();
  for (const entry of Object.values(done.files)) {
    if (entry?.localPath && entry.url) hostedLocalPaths.add(entry.localPath);
  }

  const alreadyHosted = (selection) => {
    if (done.files[`${selection.projectId}:${selection.kind}`]?.url) return true;
    if (selection.localPath && hostedLocalPaths.has(selection.localPath)) return true;
    for (const kind of ["brochure", "site-plan", "floor-plan"]) {
      const entry = done.files[`${selection.projectId}:${kind}`];
      if (entry?.url && entry.file === selection.file) return true;
    }
    return false;
  };

  const queue = manifest.selections
    .filter((selection) => !alreadyHosted(selection))
    .slice(0, limit === Infinity ? undefined : limit);
  const totalBytes = queue.reduce((sum, s) => sum + s.bytes, 0);
  // Workers shift from `queue`, so hold the starting count for progress lines.
  const queued = queue.length;
  console.log(`${queued} of ${manifest.selections.length} files to upload (${(totalBytes / 1073741824).toFixed(2)} GB).`);

  let sentBytes = 0;
  let completed = 0;
  let failed = 0;
  const started = Date.now();

  const uploadOne = async (selection) => {
    const key = `${selection.projectId}:${selection.kind}`;
    const absolute = path.join(RERA, selection.localPath);
    const pathname = `clients/nivasa/rera/${selection.projectId}/${selection.kind}.pdf`;

    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        const blob = await put(pathname, fs.createReadStream(absolute), {
          access: "public",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: "application/pdf",
          multipart: selection.bytes > MULTIPART_ABOVE,
          token,
        });
        done.files[key] = {
          url: blob.url,
          bytes: selection.bytes,
          file: selection.file,
          localPath: selection.localPath,
          group: selection.group || "",
        };
        sentBytes += selection.bytes;
        completed += 1;
        if (completed % 25 === 0) {
          const rate = sentBytes / 1048576 / ((Date.now() - started) / 1000);
          const remaining = (totalBytes - sentBytes) / 1048576 / Math.max(rate, 0.01);
              console.log(`${completed}/${queued} uploaded · ${rate.toFixed(1)} MB/s · ~${Math.round(remaining / 60)} min left`);
          save();
        }
        return;
      } catch (error) {
        if (attempt === ATTEMPTS) {
          failed += 1;
          console.error(`failed ${pathname}: ${error.message}`);
          return;
        }
        await wait(attempt * 2000);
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
  console.log(JSON.stringify({
    uploaded: completed,
    failed,
    totalHosted: Object.keys(done.files).length,
    minutes: Math.round((Date.now() - started) / 60000),
    manifest: UPLOADED,
    next: "npm run data:project-finder",
  }, null, 2));
}

main().catch((err) => { console.error(err); process.exit(1); });
