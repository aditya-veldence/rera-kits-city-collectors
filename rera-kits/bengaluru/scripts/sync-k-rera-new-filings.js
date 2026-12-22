// Re-pull district listing(s), upsert into on-disk JSON (keeps old rows), export new/changed since date.
// K-RERA has no "approved after" search — filter is client-side after full district table load.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { loadPhaseListRows } = require("./load-phase-list");
const pull = require("./pull-k-rera-upcoming-lib");

const ROOT = path.join(__dirname, "..");
const LISTS = path.join(ROOT, "lists");

function arg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=")[1] : fallback;
}

function csvEscape(s) {
  const t = String(s ?? "");
  if (/[",\r\n]/.test(t)) return `"${t.replace(/"/g, '""')}"`;
  return t;
}

function writeCsv(filePath, header, rows) {
  const lines = [header.join(",")];
  for (const r of rows) {
    lines.push(header.map((h) => csvEscape(r[h])).join(","));
  }
  fs.writeFileSync(filePath, lines.join("\n") + "\n", "utf8");
}

function loadDistrictProjects(district) {
  const file = pull.districtFile(district);
  if (!fs.existsSync(file)) return { file, raw: null, projects: [] };
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return { file, raw, projects: raw.projects || raw.all || [] };
}

function upsertProjects(existing, pulled) {
  const byId = new Map(existing.map((p) => [String(p.projectId), p]));
  for (const p of pulled) {
    byId.set(String(p.projectId), pull.clean(p));
  }
  return [...byId.values()];
}

function snapshotMap(projects) {
  const m = new Map();
  for (const p of projects) {
    m.set(String(p.projectId), String(p.approvedOn || "").slice(0, 10));
  }
  return m;
}

async function main() {
  const since = arg("since", "2026-01-01");
  const only = (arg("only", "both") || "both").toLowerCase();
  const districts = pull.DISTRICTS.filter((d) => {
    if (only === "both") return true;
    return d.label.toLowerCase().includes(only.replace(/\s+/g, ""));
  });
  if (!districts.length) {
    console.error("No district matched --only=", only);
    process.exit(1);
  }

  process.env.K_RERA_SYNC = "1";
  const playwright = require("playwright");
  const headless = process.env.K_RERA_HEADLESS === "1";
  const launchOpts = { headless, slowMo: headless ? 0 : 50 };
  if (process.env.K_RERA_CHROME !== "0") launchOpts.channel = "chrome";

  const beforeIds = new Map();
  for (const d of districts) {
    const { projects } = loadDistrictProjects(d);
    beforeIds.set(d.label, snapshotMap(projects));
  }

  const browser = await playwright.chromium.launch(launchOpts);
  const page = await browser.newPage();
  page.on("dialog", (dialog) => dialog.accept().catch(() => {}));
  const pulledAt = new Date().toISOString().slice(0, 10);
  const allNewRows = [];

  try {
    for (const district of districts) {
      console.log("sync pull", district.label);
      const { file, raw, projects: existing } = loadDistrictProjects(district);
      const before = beforeIds.get(district.label) || new Map();
      const rawPull = await pull.pullDistrict(page, district);
      const merged = upsertProjects(existing, rawPull.all || []);
      const approved = merged.filter((p) => /^APPROVED/i.test(p.status || "APPROVED"));
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            ...(raw || {}),
            district: district.label,
            total: rawPull.total,
            approved: approved.length,
            statuses: rawPull.statuses,
            tableStats: rawPull.tableStats,
            pulledAt,
            syncSince: since,
            source: pull.URL,
            projects: approved,
          },
          null,
          2,
        ),
      );
      console.log("upserted", district.label, "was", existing.length, "now", approved.length);

      for (const p of approved) {
        const id = String(p.projectId);
        const on = String(p.approvedOn || "").slice(0, 10);
        if (!on || on < since) continue;
        const prev = before.get(id);
        if (!prev || prev !== on) {
          allNewRows.push({
            district: district.label,
            projectId: id,
            approvedOn: on,
            previousApprovedOn: prev || "",
            isNewId: prev ? "no" : "yes",
            project: p.project,
            promoter: p.promoter,
            rera: p.rera,
            taluk: p.taluk,
            type: p.type,
          });
        }
      }
    }
  } finally {
    await browser.close();
  }

  const phaseIds = new Set(
    loadPhaseListRows().map((r) => r.archiveId).filter(Boolean).map(String),
  );
  const notOnPhase = allNewRows.filter((r) => !phaseIds.has(r.projectId));

  const header = [
    "district",
    "projectId",
    "approvedOn",
    "previousApprovedOn",
    "isNewId",
    "project",
    "promoter",
    "rera",
    "taluk",
    "type",
  ];
  const outAll = path.join(LISTS, `rera-new-filings-since-${since}.csv`);
  writeCsv(outAll, header, allNewRows.sort((a, b) => a.approvedOn.localeCompare(b.approvedOn)));
  const outPhase = path.join(LISTS, `rera-new-not-on-phase-list-since-${since}.csv`);
  writeCsv(outPhase, header, notOnPhase.sort((a, b) => a.approvedOn.localeCompare(b.approvedOn)));

  spawnSync(process.execPath, [path.join(__dirname, "merge-lists.js")], { cwd: ROOT, stdio: "inherit" });
  spawnSync(process.execPath, [path.join(__dirname, "build-rera-2026-buckets.js")], { cwd: ROOT, stdio: "inherit" });

  console.log(
    JSON.stringify(
      {
        since,
        newOrUpdatedRows: allNewRows.length,
        notOnPhaseList: notOnPhase.length,
        outputs: [path.basename(outAll), path.basename(outPhase)],
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
