const fs = require("fs");
const path = require("path");
const { DATA_ROOT, ensureDataDirs } = require("./tg-paths");
const { extractGridRows } = require("./tg-search-parse");

const FAIL_DIR = () => path.join(DATA_ROOT, "lists", "page-investigations");

async function diagnoseListPage(page) {
  return page.evaluate(() => {
    const grid = document.querySelector("#gridview");
    const body = document.body?.innerText || "";
    const links = grid ? [...grid.querySelectorAll("a, button, input[type=button], input[type=submit]")] : [];
    const pagerLinks = links
      .map((el) => ({
        tag: el.tagName,
        text: (el.textContent || el.value || "").trim().slice(0, 40),
        href: el.getAttribute("href"),
        onclick: (el.getAttribute("onclick") || "").slice(0, 160),
        disabled: el.disabled || el.classList?.contains("disabled"),
      }))
      .filter((l) => l.text && !l.disabled);
    let dataRowCount = 0;
    const trs = grid?.querySelectorAll("table tr") || [];
    trs.forEach((tr) => {
      if (tr.querySelectorAll("td").length >= 3) dataRowCount += 1;
    });
    return {
      url: location.href,
      readyState: document.readyState,
      dataRowCount,
      tableRowCount: trs.length,
      noRecordsBanner:
        Boolean(grid?.querySelector("h4")) && /no\s*records\s*found/i.test(grid?.innerText || ""),
      pageTraverse: document.querySelector("#pageTraverse")?.value ?? null,
      pagerLinks,
      captchaVisible: Boolean(document.querySelector("#Captcha")),
      invalidCaptcha: /invalid\s*captcha|captcha\s*is\s*invalid/i.test(body),
      validationErrors: [...document.querySelectorAll(".validation-summary-errors li, .field-validation-error")]
        .map((e) => e.textContent.trim())
        .filter(Boolean)
        .slice(0, 8),
    };
  });
}

async function diagnoseSearchState(page) {
  const list = await diagnoseListPage(page);
  return {
    ...list,
    hasResults: list.dataRowCount > 0,
    likelyStillLoading:
      !list.hasResults && !list.noRecordsBanner && !list.invalidCaptcha && list.captchaVisible,
    needsCaptchaReset: list.invalidCaptcha || list.validationErrors.some((t) => /captcha/i.test(t)),
  };
}

function writeInvestigation(pageNum, kind, report) {
  ensureDataDirs();
  const dir = FAIL_DIR();
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `page-${String(pageNum).padStart(4, "0")}-${kind}-${Date.now()}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify({ pageNum, kind, at: new Date().toISOString(), report }, null, 2));
  return base;
}

async function saveInvestigationArtifacts(page, pageNum, kind, report) {
  const base = writeInvestigation(pageNum, kind, report);
  await page.screenshot({ path: `${base}.png`, fullPage: true }).catch(() => {});
  const html = await page.content().catch(() => "");
  if (html) fs.writeFileSync(`${base}.html`, html.slice(0, 800_000));
  process.stdout.write(`investigation saved: ${base}.json\n`);
  return base;
}

async function waitForGridReady(page, { pageNum, maxMs = 45_000 }) {
  const deadline = Date.now() + maxMs;
  let last;
  while (Date.now() < deadline) {
    last = await diagnoseListPage(page);
    if (last.dataRowCount > 0 || last.noRecordsBanner) return { ok: true, diag: last };
    if (last.invalidCaptcha) return { ok: false, diag: last, reason: "invalid_captcha" };
    await page.waitForTimeout(400);
  }
  return { ok: false, diag: last, reason: "grid_timeout" };
}

/**
 * Parse current page grid. On failure: diagnose, save artifacts, apply one targeted retry (not blind).
 */
async function extractPageInvestigated(page, pageNum) {
  let diag = await diagnoseListPage(page);
  if (diag.dataRowCount === 0 && !diag.noRecordsBanner) {
    const wait = await waitForGridReady(page, { pageNum, maxMs: 20_000 });
    diag = wait.diag || diag;
    if (!wait.ok) {
      await saveInvestigationArtifacts(page, pageNum, wait.reason || "grid_not_ready", diag);
    }
  }

  try {
    const grid = await extractGridRows(page);
    if (grid.rows.length) return { ok: true, grid, diag };
    const report = { diag, gridMeta: { noRecords: grid.noRecords, rawHeaders: grid.rawHeaders } };
    await saveInvestigationArtifacts(page, pageNum, "zero_rows_parsed", report);
    return { ok: false, grid, diag, reason: "zero_rows_parsed" };
  } catch (err) {
    const report = { diag, error: err.message };
    await saveInvestigationArtifacts(page, pageNum, "extract_error", report);
    if (/destroyed|navigation|context/i.test(err.message)) {
      const wait = await waitForGridReady(page, { pageNum, maxMs: 30_000 });
      if (wait.ok && wait.diag?.dataRowCount > 0) {
        try {
          const grid = await extractGridRows(page);
          if (grid.rows.length) {
            process.stdout.write(`page ${pageNum}: recovered after navigation (${grid.rows.length} rows)\n`);
            return { ok: true, grid, diag: wait.diag };
          }
        } catch (retryErr) {
          await saveInvestigationArtifacts(page, pageNum, "extract_retry_failed", {
            error: retryErr.message,
            diag: wait.diag,
          });
        }
      }
    }
    return { ok: false, error: err, diag, reason: "extract_error" };
  }
}

async function findNextControl(page, targetPageNum) {
  const btnNext = page.locator("#btnNext, input#btnNext, button#btnNext, button[name='Command'][value='Next']");
  if ((await btnNext.count()) > 0) {
    const disabled = await btnNext.first().isDisabled().catch(() => false);
    if (!disabled) {
      await page.evaluate((n) => {
        const el = document.querySelector("#pageTraverse");
        if (el) el.value = String(n);
      }, targetPageNum);
      return { locator: btnNext.first(), via: "btnNext" };
    }
  }
  const next = page.locator("#gridview a").filter({ hasText: /^Next/i });
  if ((await next.count()) > 0) return { locator: next.first(), via: "next_link" };
  const num = page.locator("#gridview a").filter({ hasText: new RegExp(`^${targetPageNum}$`) });
  if ((await num.count()) > 0) return { locator: num.first(), via: `page_${targetPageNum}` };
  return null;
}

async function goNextPageInvestigated(page, currentPageNum) {
  const before = await diagnoseListPage(page);
  const target = currentPageNum + 1;
  const control = await findNextControl(page, target);
  if (!control) {
    const report = { before, issue: "no_pager_control", wantedPage: target };
    await saveInvestigationArtifacts(page, currentPageNum, "pager_missing", report);
    return { ok: false, reason: "no_pager_control", report };
  }

  process.stdout.write(`page ${currentPageNum} → ${target} via ${control.via}\n`);
  try {
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 90_000 }).catch(() => null),
      control.locator.click(),
    ]);
  } catch (err) {
    const report = { before, error: err.message, via: control.via };
    await saveInvestigationArtifacts(page, currentPageNum, "pager_click_failed", report);
    return { ok: false, reason: "pager_click_failed", error: err };
  }

  await page.waitForLoadState("domcontentloaded", { timeout: 60_000 }).catch(() => {});
  const ready = await waitForGridReady(page, { pageNum: target, maxMs: 45_000 });
  if (!ready.ok) {
    await saveInvestigationArtifacts(page, target, ready.reason || "after_nav_grid", ready.diag);
    return { ok: false, reason: ready.reason, diag: ready.diag };
  }
  return { ok: true, diag: ready.diag };
}

module.exports = {
  diagnoseListPage,
  diagnoseSearchState,
  extractPageInvestigated,
  goNextPageInvestigated,
  waitForGridReady,
  saveInvestigationArtifacts,
  FAIL_DIR,
};