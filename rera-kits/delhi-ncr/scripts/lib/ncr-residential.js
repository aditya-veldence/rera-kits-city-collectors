/** Shared residential filter for NCR portals (listing row or enrich). */

const COMMERCIAL_HINT = /\b(commercial|sco|shop|office|mall|retail|warehouse|industrial)\b/i;
const RESIDENTIAL_HINT = /\b(residential|apartment|flat|group housing|plotted colony|ddjay|villa|township)\b/i;

function normalizeType(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

/** UP-RERA listing includes ProjectType column. */
function isUpResidential(row) {
  const t = normalizeType(row.projectType);
  if (!t) return false;
  if (/^residential$/i.test(t)) return true;
  if (/mixed/i.test(t) && RESIDENTIAL_HINT.test(t)) return true;
  return RESIDENTIAL_HINT.test(t) && !/^commercial$/i.test(t);
}

/** HARERA list has no type — use name heuristics until wave-1 detail enrich. */
function isHaryanaResidentialHeuristic(row) {
  const name = normalizeType(row.project || row.name);
  if (COMMERCIAL_HINT.test(name) && !RESIDENTIAL_HINT.test(name)) return false;
  if (/\b(sco|shop\s*complex|centre|center|mall)\b/i.test(name)) return false;
  return true;
}

function registrationYearFromUpRera(rera) {
  const m = String(rera || "").match(/\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  return Number(m[2]);
}

function registrationYearUp(row) {
  const fromRera = registrationYearFromUpRera(row?.rera);
  if (fromRera) return fromRera;
  const y = row?.registrationYearEnriched ?? row?.registrationYear;
  return y != null ? Number(y) : null;
}

function registrationYearFromHaryanaCert(cert) {
  const m = String(cert || "").match(/GGM\/\d+\/\d+\/(\d{4})\//i);
  if (m) return Number(m[1]);
  const dated = String(cert || "").match(/DATED\s+\d{2}\.\d{2}\.(\d{4})/i);
  return dated ? Number(dated[1]) : null;
}

function registrationYearFromHaryanaProjectId(reraProjectId) {
  const m = String(reraProjectId || "").match(/RERA-GRG-\d+-(\d{4})\b/i);
  return m ? Number(m[1]) : null;
}

/** Best available registration year on HARERA listing row. */
function registrationYearHaryana(row) {
  return (
    registrationYearFromHaryanaCert(row.registrationCertificate) ||
    registrationYearFromHaryanaProjectId(row.reraProjectId) ||
    null
  );
}

/** UP project type filter */
function isUpProjectType(row, { residential = true, commercial = false, mixed = false } = {}) {
  const t = normalizeType(row.projectType);
  if (!t) return residential;
  if (/^residential$/i.test(t)) return residential;
  if (/^commercial$/i.test(t)) return commercial;
  if (/mixed/i.test(t)) return mixed || residential;
  if (isUpResidential(row)) return residential;
  return commercial;
}

module.exports = {
  isUpResidential,
  isHaryanaResidentialHeuristic,
  registrationYearFromUpRera,
  registrationYearUp,
  registrationYearFromHaryanaCert,
  registrationYearFromHaryanaProjectId,
  registrationYearHaryana,
  isUpProjectType,
  COMMERCIAL_HINT,
  RESIDENTIAL_HINT,
};