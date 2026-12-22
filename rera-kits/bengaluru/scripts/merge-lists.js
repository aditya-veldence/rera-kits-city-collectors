const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "lists");

// Working set = every APPROVED Bengaluru filing. Pass --from=YYYY-MM-DD to date-cut.
const FROM_DATE =
  process.env.FROM_DATE
  || process.argv.find((a) => a.startsWith("--from="))?.split("=")[1]
  || "";

function loadCdp(file) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  return raw.result?.value || raw;
}

function clean(project) {
  const certificate = project.certificate
    ? project.certificate.startsWith("http")
      ? project.certificate
      : "https://rera.karnataka.gov.in" + project.certificate
    : "";
  return {
    project: project.project,
    promoter: project.promoter,
    rera: project.rera,
    ack: project.ack,
    projectId: project.projectId,
    district: project.district,
    taluk: project.taluk,
    type: project.type,
    status: project.status,
    approvedOn: project.approvedOn,
    completion: project.completion,
    certificate,
  };
}

function csv(rows) {
  const cols = [
    "project",
    "promoter",
    "rera",
    "ack",
    "district",
    "taluk",
    "type",
    "approvedOn",
    "completion",
    "projectId",
    "certificate",
  ];
  const esc = (value) => `"${String(value || "").replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((row) => cols.map((col) => esc(row[col])).join(","))].join("\n");
}

function resolveSources() {
  const fromCdp = process.argv.indexOf("--from-cdp");
  if (fromCdp !== -1) {
    return {
      urban: loadCdp(path.resolve(process.argv[fromCdp + 1])),
      rural: loadCdp(path.resolve(process.argv[fromCdp + 2])),
      pulledAt: new Date().toISOString().slice(0, 10),
    };
  }

  const urbanFile = path.join(OUT, "bengaluru-urban-approved.json");
  const ruralFile = path.join(OUT, "bengaluru-rural-approved.json");
  if (fs.existsSync(urbanFile) && fs.existsSync(ruralFile)) {
    const urban = JSON.parse(fs.readFileSync(urbanFile, "utf8"));
    const rural = JSON.parse(fs.readFileSync(ruralFile, "utf8"));
    if (!urban.pulledAt) {
      throw new Error(
        "lists/bengaluru-*-approved.json must be refreshed from K-RERA (run pull-k-rera-upcoming.js).",
      );
    }
    return {
      urban: { ...urban, all: urban.projects || urban.all },
      rural: { ...rural, all: rural.projects || rural.all },
      pulledAt: urban.pulledAt || rural.pulledAt || new Date().toISOString().slice(0, 10),
    };
  }

  throw new Error(
    "No K-RERA list on disk. Run: node scripts/pull-k-rera-upcoming.js "
      + "(or fetch-project-list.js --from-cdp then merge-lists.js).",
  );
}

const { urban, rural, pulledAt } = resolveSources();

const approved = [...urban.all, ...rural.all]
  .filter((project) => project.status === "APPROVED")
  .map(clean);

const upcoming = approved
  .filter((project) => !FROM_DATE || String(project.completion || "") >= FROM_DATE)
  .sort(
    (a, b) =>
      String(a.completion).localeCompare(String(b.completion))
      || String(a.project).localeCompare(String(b.project)),
  );

const residential = upcoming.filter((project) => /Residential|Mixed/i.test(project.type));

fs.mkdirSync(OUT, { recursive: true });

const meta = {
  source: "K-RERA Project Status https://rera.karnataka.gov.in/viewAllProjects",
  dataOrigin: "K-RERA listing only (not phase list or manual edits)",
  pulledAt,
  districts: ["Bengaluru Urban", "Bengaluru Rural"],
  upcomingMeans: FROM_DATE
    ? `Status APPROVED and latest stated completion date on or after ${FROM_DATE}`
    : "Status APPROVED; no completion-date cutoff",
  fromDate: FROM_DATE || null,
  counts: {
    urbanFilings: urban.total || urban.all.length,
    ruralFilings: rural.total || rural.all.length,
    approved: approved.length,
    upcoming: upcoming.length,
    upcomingResidentialOrMixed: residential.length,
  },
};

fs.writeFileSync(path.join(OUT, "upcoming.json"), JSON.stringify({ ...meta, projects: upcoming }, null, 2));
fs.writeFileSync(path.join(OUT, "upcoming.csv"), csv(upcoming));
fs.writeFileSync(path.join(OUT, "upcoming-residential.csv"), csv(residential));
fs.writeFileSync(path.join(OUT, "approved.json"), JSON.stringify({ ...meta, projects: approved }, null, 2));

console.log(JSON.stringify({ counts: meta.counts, fromDate: FROM_DATE }, null, 2));
