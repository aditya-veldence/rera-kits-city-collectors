const fs = require("fs");
const { FILES } = require("./maha-paths");

function emptyProgress() {
  return { wave1Done: {}, wave2Done: {}, passDone: {}, failed: [] };
}

function loadDetailsProgress() {
  if (!fs.existsSync(FILES.detailsFetchProgress)) return emptyProgress();
  const raw = JSON.parse(fs.readFileSync(FILES.detailsFetchProgress, "utf8").replace(/^\uFEFF/, ""));
  return {
    wave1Done: raw.wave1Done || {},
    wave2Done: raw.wave2Done || {},
    passDone: raw.passDone || {},
    failed: raw.failed || [],
  };
}

/** Documents-step map: per download pass with --pass=N, otherwise the full wave 2. */
function docsDoneMap(progress, pass) {
  if (!pass) return progress.wave2Done;
  progress.passDone[pass] = progress.passDone[pass] || {};
  return progress.passDone[pass];
}

/** A project fully done in wave 2 counts as done for every pass. */
function docsDone(progress, pass, viewId) {
  const id = String(viewId);
  return Boolean(progress.wave2Done[id] || (pass && progress.passDone[pass]?.[id]));
}

function saveDetailsProgress(progress) {
  fs.mkdirSync(require("path").dirname(FILES.detailsFetchProgress), { recursive: true });
  // Write-then-rename so a crash or forced stop mid-save never corrupts progress.
  const tmp = `${FILES.detailsFetchProgress}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(progress, null, 2));
  fs.renameSync(tmp, FILES.detailsFetchProgress);
}

module.exports = { loadDetailsProgress, saveDetailsProgress, emptyProgress, docsDoneMap, docsDone };
