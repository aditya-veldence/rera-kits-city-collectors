// K-RERA listing approvedOn only → phase-list grades → pre/post 2026 buckets.
const fs = require("fs");
const path = require("path");
const { loadPhaseListRows, gradeRank } = require("./load-phase-list");

const ROOT = path.join(__dirname, "..");
const LISTS = path.join(ROOT, "lists");
const UPCOMING_PATH = path.join(LISTS, "upcoming.json");

const POST_START = "2026-08-19";
const YEAR_START = "2026-01-01";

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
  const body = lines.join("\n") + "\n";
  try {
    fs.writeFileSync(filePath, body, "utf8");
  } catch (err) {
    if (err.code !== "EBUSY" && err.code !== "EPERM") throw err;
    const alt = filePath.replace(/\.csv$/i, "-latest.csv");
    fs.writeFileSync(alt, body, "utf8");
    console.warn("locked", path.basename(filePath), "-> wrote", path.basename(alt));
  }
}

function isABC(grade) {
  return gradeRank(String(grade || "").trim()) <= 5;
}

function main() {
  const upcomingMeta = JSON.parse(fs.readFileSync(UPCOMING_PATH, "utf8"));
  const projects = upcomingMeta.projects || [];

  const gradeById = new Map();
  for (const row of loadPhaseListRows()) {
    if (!row.archiveId) continue;
    gradeById.set(String(row.archiveId), {
      grade: row.grade,
      society: row.society,
      phase: row.phase,
      phaseRera: row.rera,
    });
  }

  const listingRows = projects.map((p) => {
    const id = String(p.projectId || "");
    const phase = gradeById.get(id);
    return {
      projectId: id,
      project: p.project || "",
      promoter: p.promoter || "",
      rera: p.rera || "",
      district: p.district || "",
      taluk: p.taluk || "",
      type: p.type || "",
      approvedOn: String(p.approvedOn || "").slice(0, 10),
      grade: phase?.grade || "",
      society: phase?.society || "",
      phase: phase?.phase || "",
      onPhaseList: phase ? "yes" : "no",
    };
  });

  listingRows.sort(
    (a, b) =>
      (a.approvedOn || "9999").localeCompare(b.approvedOn || "9999") ||
      a.project.localeCompare(b.project),
  );

  const listingHeader = [
    "projectId",
    "approvedOn",
    "grade",
    "onPhaseList",
    "society",
    "phase",
    "project",
    "promoter",
    "rera",
    "district",
    "taluk",
    "type",
  ];
  const listingOut = path.join(LISTS, "rera-krera-listing-with-grades.csv");
  writeCsv(listingOut, listingHeader, listingRows);

  const buckets = [];
  for (const row of listingRows) {
    const on = row.approvedOn;
    if (!on) continue;
    if (on >= POST_START) {
      buckets.push({ ...row, bucket: "post-19-aug-all" });
    } else if (on >= YEAR_START && on < POST_START && isABC(row.grade)) {
      buckets.push({ ...row, bucket: "pre-19-aug-ABC" });
    }
  }

  buckets.sort((a, b) => {
    const bc = a.bucket.localeCompare(b.bucket);
    if (bc) return bc;
    return a.approvedOn.localeCompare(b.approvedOn) || a.project.localeCompare(b.project);
  });

  const bucketHeader = ["bucket", ...listingHeader];
  const bucketsOut = path.join(LISTS, "rera-2026-buckets.csv");
  writeCsv(bucketsOut, bucketHeader, buckets);

  const pre = buckets.filter((r) => r.bucket === "pre-19-aug-ABC");
  const post = buckets.filter((r) => r.bucket === "post-19-aug-all");

  const meta = {
    builtAt: new Date().toISOString(),
    upcomingPulledAt: upcomingMeta.pulledAt || null,
    approvedOnSource: "K-RERA listing column only (upcoming.json)",
    gradeSource: "lists/RERA-PHASE-LIST.md by projectId",
    rules: {
      pre: `Phase-list A/B/C; ${YEAR_START} <= approvedOn < ${POST_START}`,
      post: `All listing rows; approvedOn >= ${POST_START}`,
    },
    counts: {
      listingTotal: listingRows.length,
      listingMissingApprovedOn: listingRows.filter((r) => !r.approvedOn).length,
      onPhaseList: listingRows.filter((r) => r.onPhaseList === "yes").length,
      preABC: pre.length,
      postAll: post.length,
      bucketTotal: buckets.length,
    },
    outputs: {
      listingWithGrades: path.basename(listingOut),
      buckets: path.basename(bucketsOut),
    },
  };

  const metaOut = path.join(LISTS, "rera-2026-buckets.meta.json");
  fs.writeFileSync(metaOut, JSON.stringify(meta, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(meta, null, 2));
}

main();
