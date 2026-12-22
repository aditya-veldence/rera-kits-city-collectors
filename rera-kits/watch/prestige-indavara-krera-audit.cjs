/**
 * Exhaustive live K-RERA audit: Prestige Indavara / Chikkamagaluru / alternate names & SPVs.
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const URL = "https://rera.karnataka.gov.in/viewAllProjects";
const OUT = path.join(__dirname, "state", "prestige-indavara-krera-audit.json");

const TABS = [
  { key: "applied", label: /Applications Applied For Registration/i },
  { key: "under_process", label: /Applications under Process/i },
  { key: "under_query", label: /Applications under Query/i },
  { key: "approved", label: /Applications Approved/i },
];

const PROMOTER_NEEDLES = [
  "PRESTIGE ESTATES",
  "PRESTIGE FALCON",
  "PRESTIGE HABITAT",
  "PRESTIGE SOUTHCITY",
  "PRESTIGE PROJECTS",
  "PRESTIGE OFFICE",
  "PRESTIGE CONSTRUCTION",
  "PRESTIGE DEVELOP",
  "PRESTIGE ",
];

const PROJECT_NEEDLES = [
  "INDAVARA",
  "CHIKMAGALUR",
  "CHIKKAMAGALUR",
  "PRESTIGE",
  "HILL",
  "PLOT",
  "ESTATE",
  "VILLA",
  "COFFEE",
  "RESORT",
];

function parseRow(row) {
  return row.replace(/\s+/g, " ").trim();
}

function rowFlags(text) {
  const u = text.toUpperCase();
  return {
    prestigePromoter: PROMOTER_NEEDLES.some((n) => u.includes(n)),
    indavara: /INDAVARA/i.test(text),
    chikkamagalur: /CHIKKAMAGALUR|CHIKMAGALUR/i.test(text),
    prestigeName: /\bPRESTIGE\b/i.test(text),
    plotted: /PLOTTED/i.test(text),
  };
}

function scoreRow(text) {
  const f = rowFlags(text);
  let s = 0;
  if (f.indavara) s += 5;
  if (f.prestigePromoter && f.chikkamagalur) s += 4;
  if (f.prestigeName && f.chikkamagalur) s += 3;
  if (f.prestigePromoter && f.plotted) s += 2;
  return { score: s, flags: f };
}

async function loadAllRows(page, q) {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.getByRole("link", { name: q.tabLabel }).click();
  await page.locator("#projectName").waitFor({ state: "visible", timeout: 90000 });
  await page.locator("#projectName").fill(q.project || "");
  await page.locator("#firmName").fill(q.promoter || "");
  if (q.district) await page.locator("#projectDist").selectOption({ label: q.district });
  if (q.taluk) await page.locator("#projectTaluk").selectOption({ label: q.taluk }).catch(() => {});
  await page.locator('input[name="btn1"][value="Search"]').click();
  await page.waitForTimeout(7000);

  await page
    .evaluate(() => {
      try {
        const dt = window.$("#approvedTable").DataTable();
        dt.page.len(-1).draw(false);
      } catch (_) {}
    })
    .catch(() => {});
  await page.waitForTimeout(3000);

  return page.evaluate(() => {
    const info = document.querySelector("#approvedTable_info")?.innerText || "";
    const tbody = document.querySelector("#approvedTable tbody");
    if (!tbody) return { info, rows: [] };
    const rows = [...tbody.querySelectorAll("tr")]
      .map((tr) => tr.innerText.replace(/\s+/g, " ").trim())
      .filter((t) => t && !/no data available/i.test(t));
    return { info, rows };
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const report = {
    auditedAt: new Date().toISOString(),
    source: URL,
    conclusion: null,
    districtFullLists: {},
    searchPasses: {},
    candidateRows: [],
    prestigeInChikkamagalur: [],
    indavaraAnywhere: [],
  };

  const passes = [
    { id: "district_only", project: "", promoter: "", district: "Chikkamagaluru" },
    { id: "indavara_state", project: "Indavara", promoter: "", district: "" },
    { id: "prestige_state", project: "Prestige", promoter: "", district: "Chikkamagaluru" },
    { id: "prestige_estates_chik", project: "", promoter: "Prestige", district: "Chikkamagaluru" },
    { id: "taluk_indavara", project: "", promoter: "", district: "Chikkamagaluru", taluk: "Chikkamagaluru" },
    { id: "project_indavara_chik", project: "Prestige Indavara", promoter: "", district: "Chikkamagaluru" },
    { id: "project_indavara_only", project: "Indavara", promoter: "", district: "Chikkamagaluru" },
  ];

  for (const tab of TABS) {
    for (const pass of passes) {
      const key = `${tab.key}/${pass.id}`;
      try {
        const { info, rows } = await loadAllRows(page, {
          tabLabel: tab.label,
          ...pass,
        });
        report.searchPasses[key] = { info, count: rows.length };
        if (pass.id === "district_only") report.districtFullLists[tab.key] = { info, count: rows.length, rows };

        for (const row of rows) {
          const { score, flags } = scoreRow(row);
          if (flags.indavara) {
            report.indavaraAnywhere.push({ tab: tab.key, pass: pass.id, row });
          }
          if (flags.prestigePromoter && flags.chikkamagalur) {
            report.prestigeInChikkamagalur.push({ tab: tab.key, pass: pass.id, row });
          }
          if (score >= 3) {
            report.candidateRows.push({ tab: tab.key, pass: pass.id, score, flags, row });
          }
        }
      } catch (e) {
        report.searchPasses[key] = { error: String(e.message || e).split("\n")[0] };
      }
    }
  }

  await browser.close();

  const uniq = new Map();
  for (const c of report.candidateRows) uniq.set(c.row, c);
  report.candidateRows = [...uniq.values()].sort((a, b) => b.score - a.score);

  const registered =
    report.prestigeInChikkamagalur.length > 0 ||
    report.indavaraAnywhere.some((r) => /PRESTIGE/i.test(r.row)) ||
    report.candidateRows.some((c) => c.score >= 5);

  report.conclusion = registered
    ? "POSSIBLE_MATCH — review candidateRows (may be same deal under different listing name)"
  : "NOT_ON_K_RERA — no Prestige / Indavara Chikkamagaluru filing found in any checked tab or name variant";

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  console.log(report.conclusion);
  console.log("prestigeInChikkamagalur:", report.prestigeInChikkamagalur.length);
  console.log("indavaraAnywhere:", report.indavaraAnywhere.length);
  console.log("top candidates:", report.candidateRows.slice(0, 5));
  console.log("written", OUT);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});