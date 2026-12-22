// One-page probe: Hyderabad + Residential, CAPTCHA like Maha, dump sample to lists/tg-probe-sample.json
const fs = require("fs");
const path = require("path");
const { FILES, ensureDataDirs } = require("./lib/tg-paths");

ensureDataDirs();
process.argv.push("--limit-pages=1");

const { spawnSync } = require("child_process");

const r = spawnSync(process.execPath, [path.join(__dirname, "pull-tg-rera-listings.js"), "--limit-pages=1"], {
  cwd: path.join(__dirname, ".."),
  stdio: "inherit",
  env: process.env,
});

if (r.status !== 0) process.exit(r.status);

if (fs.existsSync(FILES.listings)) {
  const data = JSON.parse(fs.readFileSync(FILES.listings, "utf8"));
  const sample = {
    probedAt: new Date().toISOString(),
    total: data.total,
    firstProjects: (data.projects || []).slice(0, 5),
    headersFromFirst: data.projects?.[0]?._raw ? Object.keys(data.projects[0]._raw) : [],
  };
  fs.writeFileSync(FILES.probeSample, JSON.stringify(sample, null, 2));
  console.log("wrote lists/tg-probe-sample.json");
}