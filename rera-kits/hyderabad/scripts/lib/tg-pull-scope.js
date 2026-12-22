/** Districts and project types for Phase 1 listing pulls. */

const { districtsFromEnv } = require("./tg-districts");

const HOUSING_PROJECT_TYPES = [
  "Residential",
  "Mixed Development (Residential & Commercial)",
  "Residential - TGHB",
];

function projectTypesFromEnv() {
  const raw = process.env.TG_PROJECT_TYPES || "";
  if (raw.trim()) {
    return raw
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [...HOUSING_PROJECT_TYPES];
}

function jobKey(job) {
  return `${job.district}\0${job.projectType}`;
}

function buildJobs(districts, projectTypes) {
  const jobs = [];
  for (const d of districts) {
    for (const projectType of projectTypes) {
      jobs.push({
        district: d.label,
        districtKey: d.key,
        projectType,
        pagesDone: 0,
        status: "pending",
      });
    }
  }
  return jobs;
}

function ensureJobs(progress, districts, projectTypes) {
  if (!progress.jobs) progress.jobs = [];
  const have = new Set(progress.jobs.map(jobKey));
  for (const d of districts) {
    for (const projectType of projectTypes) {
      const job = { district: d.label, districtKey: d.key, projectType, pagesDone: 0, status: "pending" };
      if (!have.has(jobKey(job))) {
        progress.jobs.push(job);
        have.add(jobKey(job));
      }
    }
  }
}

function migrateLegacyProgress(progress, projectTypes) {
  if (!progress.jobs?.length) return;
  const residential = projectTypes[0] || "Residential";
  const legacyJob = progress.jobs.find((j) => j.district === "Hyderabad" && j.projectType === residential);
  if (!legacyJob || legacyJob.status === "done") return;
  const total = Object.keys(progress.byRera || {}).length;
  const pages = Number(progress.pagesDone || legacyJob.pagesDone || 0);
  if (total >= 400 && pages >= 51) {
    legacyJob.status = "done";
    legacyJob.pagesDone = pages;
    process.stdout.write(`legacy pull marked done: Hyderabad + ${residential} (${total} unique, ${pages} pages)\n`);
  }
}

module.exports = {
  HOUSING_PROJECT_TYPES,
  projectTypesFromEnv,
  buildJobs,
  ensureJobs,
  migrateLegacyProgress,
  jobKey,
};