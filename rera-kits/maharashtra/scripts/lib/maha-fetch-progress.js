const fs = require("fs");
const { FILES } = require("./maha-paths");

/** @typedef {{ at: string, folder?: string, files?: number }} ProgressEntry */

function loadFetchProgress() {
  if (!fs.existsSync(FILES.fetchProgress)) {
    return { certs: { done: {} }, spa: { done: {} } };
  }
  const raw = JSON.parse(fs.readFileSync(FILES.fetchProgress, "utf8"));
  return {
    certs: { done: raw.certs?.done || raw.done || {} },
    spa: { done: raw.spa?.done || raw.spaDone || {} },
  };
}

function saveFetchProgress(progress) {
  fs.mkdirSync(require("path").dirname(FILES.fetchProgress), { recursive: true });
  const payload = {
    version: 2,
    certs: progress.certs,
    spa: progress.spa,
    done: progress.certs.done,
    spaDone: progress.spa.done,
  };
  fs.writeFileSync(FILES.fetchProgress, JSON.stringify(payload, null, 2));
}

function countDone(doneMap, viewIds) {
  if (!viewIds) return Object.keys(doneMap || {}).length;
  const set = new Set(viewIds.map(String));
  return Object.keys(doneMap || {}).filter((id) => set.has(id)).length;
}

module.exports = { loadFetchProgress, saveFetchProgress, countDone };
