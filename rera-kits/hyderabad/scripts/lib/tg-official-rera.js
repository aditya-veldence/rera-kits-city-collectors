const https = require("https");
const { namesMatch, projectIdBase, isOfficialReraNumber } = require("./tg-identity");

const SEARCH_URL = "https://rera.telangana.gov.in/Search/usp_GetSearchData";
const SOURCE_PAGE = "https://rera.telangana.gov.in/Search";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function postSearch(fields) {
  return new Promise((resolve, reject) => {
    const boundary = `----tg${Date.now()}${Math.random().toString(16).slice(2)}`;
    let body = "";
    for (const [k, v] of Object.entries(fields)) {
      body += `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v ?? ""}\r\n`;
    }
    body += `--${boundary}--\r\n`;
    const req = https.request(
      {
        method: "POST",
        hostname: "rera.telangana.gov.in",
        path: "/Search/usp_GetSearchData",
        headers: {
          "User-Agent": "Mozilla/5.0",
          Accept: "application/json, text/javascript, */*; q=0.01",
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "X-Requested-With": "XMLHttpRequest",
          Referer: SOURCE_PAGE,
          Origin: "https://rera.telangana.gov.in",
        },
      },
      (res) => {
        let d = "";
        res.on("data", (c) => {
          d += c;
        });
        res.on("end", () => {
          const trimmed = String(d || "").trim();
          if (!trimmed) {
            reject(new Error(`official search empty response HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(trimmed));
          } catch (err) {
            reject(new Error(`official search parse failed: ${trimmed.slice(0, 120)}`));
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(30000, () => {
      req.destroy(new Error("official search timeout"));
    });
    req.write(body);
    req.end();
  });
}

async function searchByProjectName(projectName) {
  const fields = {
    RoleID: "1",
    ProjectName: projectName || "",
    PromoterName: "",
    AgentName: "",
    DistrictID: "",
    TalukaID: "",
    VillageID: "",
  };
  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await postSearch(fields);
      return Array.isArray(res?.data) ? res.data : [];
    } catch (err) {
      lastErr = err;
      await sleep(400 * attempt);
    }
  }
  throw lastErr;
}

function officialSourceUrl(certiNo) {
  if (!isOfficialReraNumber(certiNo)) return SOURCE_PAGE;
  return `https://rerait.telangana.gov.in/searchlist/search?CertficateNo=${encodeURIComponent(certiNo)}`;
}

async function previewUrlFromCertificate(context, certiNo) {
  if (!isOfficialReraNumber(certiNo)) return "";
  const searchUrl = officialSourceUrl(certiNo);
  const page = await context.newPage();
  try {
    await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 120_000 });
    const href = await page.evaluate(() => {
      const a = [...document.querySelectorAll("a")].find((el) =>
        /PrintPreview\/PrintPreview/i.test(el.getAttribute("href") || el.href || ""),
      );
      return a ? a.href : "";
    });
    return href || "";
  } finally {
    await page.close().catch(() => null);
  }
}

function pickOfficialMatch(listing, rows) {
  const listingPid = projectIdBase(listing.projectId);
  const nameHits = rows.filter((r) => namesMatch(listing.project, r.project));
  const pool = nameHits.length ? nameHits : rows;
  const pidHits = listingPid ? rows.filter((r) => projectIdBase(r.projectID) === listingPid) : [];
  const promoterHits = pool.filter((r) => namesMatch(listing.promoter, r.name));

  let chosen = null;
  const reasons = [];

  if (pidHits.length === 1) chosen = pidHits[0];
  else if (pidHits.length > 1) {
    const certi = [...new Set(pidHits.map((r) => r.certiNo).filter(Boolean))];
    if (certi.length === 1) chosen = pidHits[0];
    else reasons.push(`multiple official rows for projectId ${listingPid}`);
  } else if (promoterHits.length === 1) chosen = promoterHits[0];
  else if (nameHits.length === 1) chosen = nameHits[0];
  else if (nameHits.length > 1) reasons.push(`multiple official name matches (${nameHits.length})`);
  else if (!rows.length) reasons.push("no official search hit");
  else reasons.push("official hits did not match listing name/projectId");

  if (chosen) {
    if (listingPid && projectIdBase(chosen.projectID) && listingPid !== projectIdBase(chosen.projectID)) {
      reasons.push(`official projectId ${chosen.projectID} != listing ${listing.projectId}`);
    }
    if (listing.project && chosen.project && !namesMatch(listing.project, chosen.project)) {
      reasons.push(`official project "${chosen.project}" != listing "${listing.project}"`);
    }
    const pidMatched = listingPid && projectIdBase(chosen.projectID) === listingPid;
    const projectMatched = listing.project && chosen.project && namesMatch(listing.project, chosen.project);
    if (listing.promoter && chosen.name && !namesMatch(listing.promoter, chosen.name) && !(pidMatched && projectMatched)) {
      reasons.push(`official promoter "${chosen.name}" != listing "${listing.promoter}"`);
    }
    if (!isOfficialReraNumber(chosen.certiNo)) {
      reasons.push("official row missing P-certificate number");
    }
  }

  return { chosen, reasons, hitCount: rows.length };
}

async function lookupOfficialRera(listing) {
  const queries = [listing.project];
  const short = String(listing.project || "")
    .replace(/\s+/g, " ")
    .trim();
  if (short.split(" ").length > 2) queries.push(short.split(" ").slice(0, 3).join(" "));

  let rows = [];
  let lastErr = null;
  const listingPid = projectIdBase(listing.projectId);
  for (const q of queries) {
    try {
      const found = await searchByProjectName(q);
      if (found.length) rows = found;
      const pidHit = listingPid && found.some((r) => projectIdBase(r.projectID) === listingPid);
      const nameHit = found.some((r) => namesMatch(listing.project, r.project));
      if (pidHit || nameHit) break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr && !rows.length) throw lastErr;

  const { chosen, reasons, hitCount } = pickOfficialMatch(listing, rows);
  const certiNo = chosen && isOfficialReraNumber(chosen.certiNo) ? String(chosen.certiNo).toUpperCase() : "";
  const pidMatched = Boolean(chosen && listingPid && projectIdBase(chosen.projectID) === listingPid);
  const hardConflict = reasons.some(
    (r) =>
      r.startsWith("multiple ") ||
      r.startsWith("official hits") ||
      r.startsWith("official projectId") ||
      r.includes("missing P-certificate"),
  );
  const keepNumber = Boolean(certiNo && !hardConflict && (pidMatched || reasons.length === 0));
  const conflict = reasons.length > 0 && (hitCount > 0 || !!chosen);
  const unknown = !keepNumber && !conflict;

  return {
    tgId: String(listing.tgId),
    projectId: listing.projectId || (chosen?.projectID ? `${chosen.projectID}/1` : ""),
    officialProjectId: chosen?.projectID || "",
    officialReraNumber: keepNumber ? certiNo : "",
    officialRegistrationNo: keepNumber ? chosen?.registrationNo || "" : "",
    legalProjectName: chosen?.project || listing.project || "",
    legalPromoterName:
      chosen?.name && namesMatch(listing.promoter, chosen.name) ? chosen.name : listing.promoter || chosen?.name || "",
    officialSearchPromoterName: chosen?.name || "",
    approvedOn: listing.approvedOn || "",
    approvedOnDisplay: listing.approvedOnDisplay || "",
    officialSourceUrl: keepNumber ? officialSourceUrl(certiNo) : SOURCE_PAGE,
    officialSearchUrl: SEARCH_URL,
    identityStatus: conflict ? "conflict" : keepNumber ? "verified" : "unknown",
    conflictReasons: reasons,
    officialHitCount: hitCount,
    lookedUpAt: new Date().toISOString(),
    unknown,
  };
}

module.exports = {
  searchByProjectName,
  lookupOfficialRera,
  officialSourceUrl,
  previewUrlFromCertificate,
  SOURCE_PAGE,
  SEARCH_URL,
};
