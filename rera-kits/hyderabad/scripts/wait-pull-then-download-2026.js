// Wait for listing pull to finish, then enrich + fetch 2026 archives (HTML + PDFs).
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { FILES, DATA_ROOT } = require("./lib/tg-paths");

const LOCK = path.join(DATA_ROOT, "lists", ".pull-tg-listings.lock");
const MIN_TOTAL = Number(process.env.TG_LISTINGS_MIN || "5000");
const POLL_MS = Number(process.env.TG_WAIT_POLL_MS || "45000");

function listingsTotal() {
  if (!fs.existsSync(FILES.listings)) return 0;
  const j = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  return j.total ?? (j.projects || []).length;
}

function pullPending() {
  if (!fs.existsSync(FILES.pullProgress)) return true;
  const p = JSON.parse(fs.readFileSync(FILES.pullProgress, "utf8"));
  const jobs = p.jobs || [];
  if (!jobs.length) return listingsTotal() < MIN_TOTAL;
  return jobs.some((j) => j.status !== "done");
}

function pullRunning() {
  if (!fs.existsSync(LOCK)) return false;
  try {
    const { pid } = JSON.parse(fs.readFileSync(LOCK, "utf8"));
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  process.stdout.write(`Waiting for metro listings (target ≥${MIN_TOTAL}) then 2026 download pipeline…\n`);
  let last = -1;
  while (true) {
    const n = listingsTotal();
    const running = pullRunning();
    const pending = pullPending();
    if (n !== last) {
      process.stdout.write(`listings=${n} pullRunning=${running} jobsPending=${pending}\n`);
      last = n;
    }
    if (n >= MIN_TOTAL && !running && !pending) break;
    if (!running && !pending && n >= 2000 && n < MIN_TOTAL) {
      process.stdout.write(`Pull finished with ${n} listings (below ${MIN_TOTAL}); continuing anyway.\n`);
      break;
    }
    await sleep(POLL_MS);
  }

  const script = path.join(__dirname, "after-pull-enrich-and-fetch-2026.js");
  const status = spawnSync(process.execPath, [script], {
    cwd: path.join(__dirname, ".."),
    stdio: "inherit",
    env: { ...process.env, TG_SKIP_REEXPORT: "1", TG_DATA_ROOT: DATA_ROOT },
  }).status;
  process.exit(status === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});