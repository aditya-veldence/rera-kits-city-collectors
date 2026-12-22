// List 2026 approvals not yet archived. Default: last K-RERA sync delta only (--backlog = all missing).
const fs = require("fs");
const path = require("path");
const { detectNew2026Projects } = require("./lib/rera-2026-archive");
const { loadSyncDeltaCsv, deltaToFetchQueue } = require("./lib/rera-2026-sync-delta");

const ROOT = path.join(__dirname, "..");
const UPCOMING = path.join(ROOT, "lists", "upcoming.json");
const OUT = path.join(ROOT, "lists", "rera-2026-new-queue.json");
const BACKLOG = process.argv.includes("--backlog");

function main() {
  const upcoming = JSON.parse(fs.readFileSync(UPCOMING, "utf8")).projects || [];
  let queue;
  let rule;
  if (BACKLOG) {
    queue = detectNew2026Projects(ROOT, upcoming);
    rule =
      "APPROVED 2026 listing without projects-2026/{id}/extract/details.json (full backlog)";
  } else {
    const { file, rows } = loadSyncDeltaCsv(ROOT);
    queue = deltaToFetchQueue(ROOT, upcoming, rows);
    rule = `Rows from last sync CSV (${path.basename(file)}): new/changed id or approvedOn, 2026 only, not yet archived`;
  }
  const payload = {
    builtAt: new Date().toISOString(),
    source: BACKLOG ? "lists/upcoming.json" : "sync delta csv + upcoming.json",
    rule,
    count: queue.length,
    projectIds: queue.map((row) => row.projectId),
    queue,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log(JSON.stringify({ out: OUT, count: queue.length, projectIds: payload.projectIds }, null, 2));
}

main();
