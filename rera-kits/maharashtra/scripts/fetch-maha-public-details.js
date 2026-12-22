// Fetch maharerait public project details (Date of Registration + general fields) after one CAPTCHA.
// Opens visible Chrome → solve CAPTCHA → calls public-view API from the browser session.
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const {
  PUBLIC_API_BASE,
  pickRegistrationDate,
  ddMmYyyyToIso,
} = require("./lib/maha-public-api");

const ROOT = path.join(__dirname, "..");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function arg(name) {
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1]?.trim();
}

function slug(name, id) {
  const s = String(name || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return `${id}-${s || "project"}`;
}

async function waitForPublicView(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await page.evaluate(() => {
      const t = document.body?.innerText || "";
      return t.includes("Date of Registration") || t.includes("Project Details");
    });
    if (ok) return true;
    await page.waitForTimeout(1500);
  }
  return false;
}

async function apiPost(page, pathSuffix, body) {
  return page.evaluate(
    async ({ base, pathSuffix, body }) => {
      const res = await fetch(`${base}/${pathSuffix}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const text = await res.text();
      try {
        return { status: res.status, json: JSON.parse(text) };
      } catch {
        return { status: res.status, json: { raw: text.slice(0, 800) } };
      }
    },
    { base: PUBLIC_API_BASE, pathSuffix, body },
  );
}

function flattenGeneralDetails(json) {
  const o = json?.responseObject || json?.data || json;
  if (!o || typeof o !== "object") return {};
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (v == null || typeof v === "object") continue;
    out[k] = v;
  }
  return out;
}

async function scrapeVisibleFields(page) {
  return page.evaluate(() => {
    const text = document.body.innerText || "";
    const pick = (label) => {
      const re = new RegExp(`${label}\\s*:\\s*([^\\n]+)`, "i");
      return (text.match(re) || [])[1]?.trim() || "";
    };
    return {
      registrationNumber: pick("Registration Number"),
      dateOfRegistration: pick("Date of Registration"),
      projectStatus: pick("Project Status"),
      projectName: pick("Project Name"),
      projectType: pick("Project Type"),
      projectLocation: pick("Project Location"),
      proposedCompletionOriginal: pick("Proposed Completion Date \\(Original\\)"),
      proposedCompletionRevised: pick("Proposed Completion Date \\(Revised\\)"),
      planningAuthority: pick("Planning Authority"),
      fullPlanningAuthorityName: pick("Full Name of the Planning Authority"),
    };
  });
}

async function main() {
  const viewId = arg("view-id") || "4656";
  const listPath = path.join(ROOT, "lists", "approved-2026.json");
  let listing = null;
  if (fs.existsSync(listPath)) {
    listing = JSON.parse(fs.readFileSync(listPath, "utf8")).projects?.find(
      (p) => String(p.viewId) === String(viewId),
    );
  }

  const url = `https://maharerait.maharashtra.gov.in/public/project/view/${viewId}`;
  const browser = await chromium.launch({
    headless: false,
    channel: "chrome",
    slowMo: 30,
  });
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: "load", timeout: 120000 });

  process.stdout.write(
    "Solve CAPTCHA in the browser window. Waiting up to 10 minutes for Project Details…\n",
  );
  const ready = await waitForPublicView(page, 600_000);
  if (!ready) {
    await browser.close();
    throw new Error("Timed out waiting for public project view after CAPTCHA");
  }

  const general = await apiPost(page, "getProjectGeneralDetailsByProjectId", { projectId: Number(viewId) });
  const reg = pickRegistrationDate(general.json);
  const visible = await scrapeVisibleFields(page);
  const flat = flattenGeneralDetails(general.json);

  const dateOfRegistration =
    reg.iso ||
    (visible.dateOfRegistration ? ddMmYyyyToIso(visible.dateOfRegistration) : "") ||
    visible.dateOfRegistration;
  const dateOfRegistrationDisplay = reg.raw || visible.dateOfRegistration || "";

  const folder = path.join(
    ROOT,
    "projects",
    slug(listing?.project || visible.projectName || "project", viewId),
  );
  const extractDir = path.join(folder, "extract");
  fs.mkdirSync(extractDir, { recursive: true });

  const detailsPath = path.join(extractDir, "details.json");
  let details = {};
  if (fs.existsSync(detailsPath)) {
    details = JSON.parse(fs.readFileSync(detailsPath, "utf8"));
  }

  details = {
    ...details,
    dateOfRegistration,
    dateOfRegistrationDisplay,
    reraRegistrationDate: dateOfRegistrationDisplay,
    approvedOn: dateOfRegistration || details.approvedOn,
    is2026ByRegistrationDate: String(dateOfRegistration).startsWith("2026"),
    lastModified: details.lastModified || listing?.lastModified,
    is2026ByLastModified: String(details.lastModified || listing?.lastModified || "").startsWith("2026"),
    identificationNote:
      "2026 scope must use dateOfRegistration (portal: Date of Registration / API: reraRegistrationDate). lastModified on search card is not approval year.",
    publicView: {
      scrapedAt: new Date().toISOString(),
      visibleFields: visible,
      api: {
        getProjectGeneralDetailsByProjectId: {
          status: general.status,
          flatFields: flat,
          registration: reg,
        },
      },
    },
  };

  fs.writeFileSync(detailsPath, JSON.stringify(details, null, 2));
  fs.writeFileSync(path.join(extractDir, "public-view-general.json"), JSON.stringify(general.json, null, 2));

  await browser.close();
  console.log(
    JSON.stringify(
      {
        viewId,
        dateOfRegistration,
        dateOfRegistrationDisplay,
        is2026ByRegistrationDate: details.is2026ByRegistrationDate,
        is2026ByLastModified: details.is2026ByLastModified,
        folder,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
