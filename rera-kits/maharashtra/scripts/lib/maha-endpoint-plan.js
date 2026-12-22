const fs = require("fs");
const { FILES } = require("./maha-paths");
const { PUBLIC_VIEW_DATA_ENDPOINTS, PAGE_OBSERVED_ENDPOINTS } = require("./maha-public-view-endpoints");

const SKIP_ENDPOINT_RE =
  /Correction|ByUserProfileId|ForInbox|Compliance$|AppList|Withdrawal|FeesDetails|Form4|ModuleDisplay|ExcelUpload|WfInterim|Penalty|OpenHouse|SubmissionNumber|RegistartionStatusForNewUser/i;

function loadCatalogApis() {
  if (!fs.existsSync(FILES.apiCatalog)) return [];
  try {
    return JSON.parse(fs.readFileSync(FILES.apiCatalog, "utf8")).apis || [];
  } catch {
    return [];
  }
}

/** Curated list + safe catalog probes (public-view may still return empty for some). */
function endpointsForProject(options = {}) {
  const probeCatalog = options.probeCatalog !== false;
  const set = new Set([...PUBLIC_VIEW_DATA_ENDPOINTS, ...PAGE_OBSERVED_ENDPOINTS]);

  if (probeCatalog) {
    for (const name of loadCatalogApis()) {
      if (SKIP_ENDPOINT_RE.test(name)) continue;
      if (/^getProject/i.test(name) || /^get(Complaint|Appeal|Agent|PastExperience)/i.test(name)) {
        set.add(name);
      }
    }
  }

  return [...set].sort();
}

function parseActiveSections(sectionListJson) {
  const root = sectionListJson?.responseObject ?? sectionListJson?.data ?? sectionListJson;
  if (!root) return [];
  const names = [];
  const walk = (node) => {
    if (!node) return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node !== "object") return;
    for (const [k, v] of Object.entries(node)) {
      if (/section|module|tab|menu|name|title|label/i.test(k) && typeof v === "string" && v.trim()) {
        names.push(v.trim());
      }
      walk(v);
    }
  };
  walk(root);
  return [...new Set(names)].slice(0, 80);
}

function buildApiIndex(endpointResults, apiDir) {
  const index = {};
  for (const [endpoint, meta] of Object.entries(endpointResults)) {
    let bytes = 0;
    const p = require("path").join(apiDir, `${endpoint}.json`);
    if (fs.existsSync(p)) {
      try {
        bytes = fs.statSync(p).size;
      } catch {
        bytes = 0;
      }
    }
    index[endpoint] = { ...meta, bytes };
  }
  return index;
}

module.exports = { endpointsForProject, parseActiveSections, buildApiIndex, SKIP_ENDPOINT_RE };
