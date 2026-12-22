// Merge rera-2026-new-queue.json into lists/rera-2026-targets.json (dedupe by projectId).
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const TARGETS = path.join(ROOT, "lists", "rera-2026-targets.json");
const QUEUE = path.join(ROOT, "lists", "rera-2026-new-queue.json");

function main() {
  const queueFile = process.argv[2] ? path.resolve(process.argv[2]) : QUEUE;
  if (!fs.existsSync(queueFile)) {
    console.error("Missing queue file:", queueFile);
    process.exit(1);
  }
  const queue = JSON.parse(fs.readFileSync(queueFile, "utf8"));
  const rows = queue.queue || [];
  if (!rows.length) {
    console.log("queue empty; targets unchanged");
    return;
  }

  let targets = { targets: [] };
  if (fs.existsSync(TARGETS)) {
    targets = JSON.parse(fs.readFileSync(TARGETS, "utf8"));
  }
  const byId = new Map((targets.targets || []).map((row) => [String(row.projectId), row]));
  let added = 0;
  for (const row of rows) {
    const id = String(row.projectId);
    if (byId.has(id)) continue;
    byId.set(id, row);
    added += 1;
  }
  const merged = [...byId.values()].sort(
    (a, b) =>
      String(a.approvedOn || "").localeCompare(String(b.approvedOn || "")) ||
      String(a.projectId).localeCompare(String(b.projectId)),
  );
  const payload = {
    ...targets,
    builtAt: new Date().toISOString(),
    totalUnique: merged.length,
    calendar2026AutoCount: merged.filter((t) => t.bucket === "calendar-2026-auto").length,
    note:
      (targets.note || "") +
      " Nightly auto bucket calendar-2026-auto: any 2026 approval discovered after initial scope.",
    targets: merged,
  };
  fs.writeFileSync(TARGETS, JSON.stringify(payload, null, 2));
  console.log(JSON.stringify({ added, totalUnique: merged.length, targets: TARGETS }, null, 2));
}

main();
