const path = require("path");
const { extractApprovedTableSource } = require("./extract-k-rera-table");

const OUT = path.join(__dirname, "..", "lists");
const URL = "https://rera.karnataka.gov.in/viewAllProjects";

const DISTRICTS = [
  { label: "Bengaluru Urban", selectValue: "Bengaluru Urban", minRecordsTotal: 4000, minApproved: 3500 },
  { label: "Bengaluru Rural", selectValue: "Bengaluru  Rural", minRecordsTotal: 650, minApproved: 600 },
];

function districtFile(district) {
  return district.label === "Bengaluru Urban"
    ? path.join(OUT, "bengaluru-urban-approved.json")
    : path.join(OUT, "bengaluru-rural-approved.json");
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

async function gotoPortal(page) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(URL, { waitUntil: "load", timeout: 180000 });
      return;
    } catch (err) {
      if (attempt === 3) throw err;
      await page.waitForTimeout(5000);
    }
  }
}

async function pullDistrict(page, district) {
  const sync = process.env.K_RERA_SYNC === "1";
  const full = process.env.K_RERA_FULL === "1";
  const minTotal = sync && !full ? Math.min(district.minRecordsTotal, 3500) : district.minRecordsTotal;

  await gotoPortal(page);
  await page.getByRole("link", { name: /Applications Approved/i }).click();
  await page.waitForTimeout(1500);
  await page.locator("#projectDist").waitFor({ state: "visible", timeout: 60000 });
  await page.locator("#projectDist").selectOption({ label: district.selectValue });
  await page.waitForTimeout(500);
  await page.locator('input[name="btn1"][value="Search"]').click();
  await page.waitForSelector("#approvedTable tbody tr", { timeout: 120000 });
  await page.waitForLoadState("networkidle", { timeout: 120000 }).catch(() => {});

  const searchDeadline = Date.now() + 120000;
  let lastTotal = 0;
  let stablePolls = 0;
  while (Date.now() < searchDeadline) {
    const total = await page.evaluate(() => {
      try {
        return $("#approvedTable").DataTable().settings()[0].fnRecordsTotal();
      } catch {
        return 0;
      }
    });
    if (total === lastTotal && total > 0) stablePolls++;
    else stablePolls = 0;
    lastTotal = total;
    if (total >= minTotal && stablePolls >= 2) break;
    await page.waitForTimeout(2000);
  }
  const minSearch = district.minRecordsTotal;
  if (lastTotal < minSearch) {
    throw new Error(
      `Search did not load ${district.label} table (recordsTotal=${lastTotal}, need >= ${minSearch}). Use visible Chrome (default).`,
    );
  }

  const expandDeadline = Date.now() + 180000;
  while (Date.now() < expandDeadline) {
    const ok = await page.evaluate(() => {
      try {
        const dt = $("#approvedTable").DataTable();
        const total = dt.settings()[0].fnRecordsTotal();
        if (dt.page.len() !== -1) {
          dt.page.len(-1).draw(false);
          return false;
        }
        return dt.rows().count() >= total;
      } catch {
        return false;
      }
    });
    if (ok) break;
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(1500);

  const tableStats = await page.evaluate(() => {
    const dt = $("#approvedTable").DataTable();
    const settings = dt.settings()[0];
    return {
      recordsTotal: settings.fnRecordsTotal(),
      rowsLoaded: dt.rows().count(),
      info: String($("#approvedTable_info").text() || ""),
    };
  });
  console.log("table", district.label, tableStats);
  if (tableStats.rowsLoaded < tableStats.recordsTotal) {
    throw new Error(
      `Incomplete table load for ${district.label}: ${tableStats.rowsLoaded}/${tableStats.recordsTotal}`,
    );
  }
  const raw = await page.evaluate(
    ({ fn, label }) => {
      const extractApprovedTable = eval("(" + fn + ")");
      return extractApprovedTable(label);
    },
    { fn: extractApprovedTableSource, label: district.label },
  );
  if (raw.error) throw new Error(raw.error + " (" + district.label + ")");
  if (raw.total < tableStats.recordsTotal) {
    throw new Error(
      `Extract row count ${raw.total} < portal recordsTotal ${tableStats.recordsTotal} (${district.label})`,
    );
  }
  if (
    (full || !sync) &&
    (tableStats.recordsTotal < district.minRecordsTotal || raw.approved < district.minApproved)
  ) {
    throw new Error(
      `Suspiciously low counts for ${district.label}: recordsTotal=${tableStats.recordsTotal} approved=${raw.approved}`,
    );
  }
  return { ...raw, tableStats };
}

module.exports = { DISTRICTS, URL, OUT, districtFile, clean, pullDistrict };
