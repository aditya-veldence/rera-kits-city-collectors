/**
 * UP-RERA — Playwright View Detail + PDF download (Noida / Ghaziabad 2026 scope).
 */
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { ensureRegionDirs, filesForRegion, projectDir, resolveApprovedList } = require("./lib/ncr-paths");
const { portalNameForKey } = require("./lib/up-districts");
const { parseUpDocuments, parseUpProjectMeta } = require("./lib/parse-up-registration");
const { classifyDocument, ensureDocFolders, safeFile } = require("./lib/ncr-doc-folders");

const REGION = "up";
process.env.NCR_REGION = REGION;
const { FILES } = filesForRegion(REGION);

const WAVE = Number(
  process.argv.find((a) => a.startsWith("--wave="))?.split("=")[1] || process.env.WAVE || "1",
);
const HEADLESS = process.env.NCR_HEADLESS !== "0";
const DELAY_MS = Number(process.env.NCR_FETCH_DELAY_MS || "500");
const PILOT = Number(process.argv.find((a) => a.startsWith("--pilot="))?.split("=")[1] || "0");
const ONLY = (process.argv.find((a) => a.startsWith("--only="))?.split("=")[1] || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadProgress() {
  if (!fs.existsSync(FILES.fetchProgress)) return { done: {} };
  return JSON.parse(fs.readFileSync(FILES.fetchProgress, "utf8"));
}

function saveProgress(p) {
  fs.writeFileSync(FILES.fetchProgress, JSON.stringify(p, null, 2));
}

function districtListUrl(portalName) {
  return (
    "https://www.up-rera.in/frm_allprojectdistrictwise.aspx?districtname=" +
    encodeURIComponent(portalName)
  );
}

async function downloadFile(url, dest, request) {
  let buf;
  if (request) {
    const res = await request.get(url, { timeout: 45000 });
    if (!res.ok()) throw new Error(`HTTP ${res.status()}`);
    buf = await res.body();
  } else {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  }
  if (buf.length < 200) throw new Error("too small");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return buf.length;
}

async function downloadViaClick(page, linkLocator, dest) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 45000 }),
    linkLocator.click(),
  ]);
  await download.saveAs(dest);
  return fs.statSync(dest).size;
}

function extFromUrl(url) {
  const m = url.match(/\.(pdf|jpg|jpeg|png)(\?|$)/i);
  return m ? m[1].toLowerCase() : "pdf";
}

function writeDocumentsMd(dir, saved) {
  const lines = ["# UP-RERA documents", "", "| Folder | File | Label |", "|---|---|---|"];
  for (const s of saved) {
    lines.push(`| ${s.folder} | ${path.basename(s.path)} | ${s.label.replace(/\|/g, "/")} |`);
  }
  fs.writeFileSync(path.join(dir, "extract", "documents.md"), lines.join("\n") + "\n");
}

async function openDistrictPage(page, portalName) {
  const url = districtListUrl(portalName);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
}

async function openProjectDetail(page, rera, portalName) {
  await openDistrictPage(page, portalName);
  const row = page.locator("tr", { hasText: rera });
  await row.getByRole("link", { name: "View Detail" }).click();
  await page.waitForURL(/View_Registration_Details/, { timeout: 90000 });
  return page.content();
}

async function main() {
  ensureRegionDirs(REGION);
  const targetList = resolveApprovedList(REGION);
  if (!fs.existsSync(targetList)) {
    console.error(`Missing ${targetList}`);
    process.exit(1);
  }
  let queue = JSON.parse(fs.readFileSync(targetList, "utf8")).projects || [];
  if (ONLY.length) queue = queue.filter((p) => ONLY.includes(p.rera) || ONLY.includes(p.reraId));
  if (PILOT > 0) queue = queue.slice(0, PILOT);

  const byDistrict = new Map();
  for (const row of queue) {
    const portal = row.district || portalNameForKey(row.districtKey);
    const key = row.districtKey || portal;
    if (!byDistrict.has(key)) byDistrict.set(key, { portalName: portalNameForKey(key) || portal, rows: [] });
    byDistrict.get(key).rows.push(row);
  }

  const progress = loadProgress();
  const browser = await chromium.launch({ channel: "chrome", headless: HEADLESS });
  const context = await browser.newContext({ userAgent: UA });
  const page = await context.newPage();

  try {
    for (const [dkey, batch] of byDistrict) {
      const portalName = batch.portalName;
      console.log(`\nDistrict: ${portalName} (${batch.rows.length} projects)`);
      await openDistrictPage(page, portalName);

      for (const row of batch.rows) {
        const progKey = row.rera;
        if (WAVE === 1 && progress.done[progKey]?.wave1) {
          console.log(`skip w1 ${row.project}`);
          continue;
        }
        if (WAVE === 2 && progress.done[progKey]?.wave2) {
          console.log(`skip w2 ${row.project}`);
          continue;
        }
        const dir = projectDir({ ...row, region: REGION }, row.reraId, REGION);
        const extract = path.join(dir, "extract");
        fs.mkdirSync(extract, { recursive: true });
        ensureDocFolders(dir);

        try {
          if (!page.url().includes("frm_allprojectdistrictwise")) await openDistrictPage(page, portalName);
          const html = await openProjectDetail(page, row.rera, portalName);
          fs.writeFileSync(path.join(extract, "registration-details.html"), html, "utf8");
          const meta = parseUpProjectMeta(html);
          const details = {
            fetchedAt: new Date().toISOString(),
            rera: row.rera,
            ...meta,
            sourceUrl: page.url(),
          };
          fs.writeFileSync(path.join(extract, "details.json"), JSON.stringify(details, null, 2));

          if (WAVE >= 2) {
            ensureDocFolders(dir);
            const docs = parseUpDocuments(html).filter((d) => d.downloadUrl && !d.downloadUrl.endsWith("/"));
            const manifest = [];
            const saved = [];
            const detailRows = page.locator("table.table tbody tr").filter({ has: page.locator("a[href*='project_upload']") });
            const rowCount = await detailRows.count();
            for (let i = 0; i < docs.length; i++) {
              const doc = docs[i];
              const folder = classifyDocument({ label: doc.label });
              const ext = extFromUrl(doc.downloadUrl);
              const dest = path.join(dir, folder, `${String(i + 1).padStart(2, "0")}-${safeFile(doc.label)}.${ext}`);
              const entry = { ...doc, folder, path: dest };
              try {
                entry.bytes = await downloadFile(doc.downloadUrl, dest, context.request);
              } catch {
                try {
                  if (i < rowCount) {
                    const link = detailRows.nth(i).locator("a[href*='project_upload']").first();
                    entry.bytes = await downloadViaClick(page, link, dest);
                  } else throw new Error("portal file host unreachable");
                } catch (e) {
                  entry.error =
                    e.message + " (UP-RERA still points legacy rera.mp.gov.in; HTML + manifest saved)";
                }
              }
              if (entry.bytes) saved.push(entry);
              manifest.push(entry);
              await sleep(80);
            }
            fs.writeFileSync(path.join(extract, "uploaded-documents.json"), JSON.stringify(manifest, null, 2));
            writeDocumentsMd(dir, saved);
            progress.done[progKey] = {
              ...(progress.done[progKey] || {}),
              wave2: new Date().toISOString(),
              saved: saved.length,
              total: docs.length,
            };
            console.log(`[wave2] ${row.project} — ${saved.length}/${docs.length} files`);
          } else {
            progress.done[progKey] = { ...(progress.done[progKey] || {}), wave1: new Date().toISOString() };
            console.log(`[wave1] ${row.project}`);
          }
        } catch (err) {
          console.error(`FAIL ${row.project}:`, err.message);
          progress.done[progKey] = { ...(progress.done[progKey] || {}), error: err.message };
        }
        saveProgress(progress);
        await sleep(DELAY_MS);
        await openDistrictPage(page, portalName);
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});