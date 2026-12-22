/**
 * Prefill CAPTCHA → click #btnSearch (same pattern as Maha prefill + Submit).
 * Set TG_CAPTCHA_AUTO_SUBMIT=0 to type and click Search yourself.
 */
const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
const { prefillCaptcha } = require("./tg-captcha-assist");
const { diagnoseSearchState } = require("./tg-page-investigate");

const ENABLED = process.env.TG_CAPTCHA_AUTO_SUBMIT !== "0";
const MAX_RETRIES = Math.max(1, Number(process.env.TG_CAPTCHA_RETRIES || "5"));
const CAPTURE_PS1 =
  process.env.TG_CAPTCHA_SUBMIT_SCRIPT ||
  process.env.MAHA_CAPTCHA_SUBMIT_SCRIPT ||
  path.join("C:", "Users", "HP-348G7", "Projects", "screen-region-capture", "Capture-Region.ps1");

function runScreenSubmit() {
  if (!fs.existsSync(CAPTURE_PS1)) {
    return { ok: false, error: `missing ${CAPTURE_PS1}` };
  }
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CAPTURE_PS1, "-ClickSubmit"],
    { encoding: "utf8", timeout: 45_000, windowsHide: true },
  );
  const out = `${r.stdout || ""}${r.stderr || ""}`;
  if (r.status === 0) return { ok: true, via: "screen-region-capture", out: out.slice(0, 200) };
  return { ok: false, error: out.slice(0, 300) || `exit ${r.status}` };
}

async function captchaStillVisible(page) {
  const cap = await page.locator(INPUT_SELECTOR).count().catch(() => 0);
  const img = await page.locator("#captchaImage").count().catch(() => 0);
  return cap > 0 && img > 0;
}

const INPUT_SELECTOR = "#Captcha";

async function searchResultsReady(page) {
  return page
    .evaluate(() => {
      const grid = document.querySelector("#gridview");
      if (!grid) return false;
      const invalid = /invalid\s*captcha|captcha\s*is\s*invalid|enter\s*valid\s*captcha/i.test(
        document.body?.innerText || "",
      );
      if (invalid) return false;
      const table = grid.querySelector("table");
      const dataCells = grid.querySelectorAll("table tbody tr td, table tr td");
      if (dataCells.length >= 3) return true;
      if (table && table.querySelectorAll("tr").length > 1) return true;
      return false;
    })
    .catch(() => false);
}

async function waitForSearchResults(page, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await searchResultsReady(page)) return true;
    await page.waitForTimeout(600);
  }
  return false;
}

async function clickSearchButton(page) {
  const clicked = await page
    .evaluate(() => {
      const btn = document.querySelector("#btnSearch");
      if (btn) {
        btn.click();
        return true;
      }
      const alt = [...document.querySelectorAll("input, button")].find((b) =>
        /^search$/i.test((b.value || b.textContent || "").trim()),
      );
      if (alt) {
        alt.click();
        return true;
      }
      return false;
    })
    .catch(() => false);
  return clicked;
}

async function captchaImageSrc(page) {
  return page.getAttribute("#captchaImage", "src").catch(() => "");
}

/** Close validation/error UI, clear the box, load a fresh image (fixes shifted layout after failed Search). */
async function resetCaptchaAfterFailure(page, memo = {}) {
  const beforeSrc = memo.lastSrc || (await captchaImageSrc(page));
  await page
    .evaluate(() => {
      const input = document.querySelector("#Captcha");
      if (input) input.value = "";
      for (const sel of [".validation-summary-errors", ".field-validation-error", ".text-danger"]) {
        document.querySelectorAll(sel).forEach((el) => {
          el.textContent = "";
          el.style.display = "none";
        });
      }
      if (typeof Swal !== "undefined" && Swal.close) Swal.close();
      const overlay = document.querySelector(".sweet-overlay, .swal2-container");
      if (overlay) overlay.remove();
    })
    .catch(() => {});

  await page.fill("#Captcha", "").catch(() => {});

  let refreshed = await page.evaluate(() => {
    if (typeof refreshCaptcha === "function") {
      refreshCaptcha();
      return "refreshCaptcha";
    }
    const btn = [...document.querySelectorAll("button")].find((b) => /try another/i.test(b.textContent || ""));
    if (btn) {
      btn.click();
      return "tryAnother";
    }
    const img = document.querySelector("#captchaImage");
    if (img) {
      const base = img.src.split("?")[0] || "/SearchList/SearchCaptcha";
      img.src = `${base}?t=${Date.now()}`;
      return "imgBust";
    }
    return "";
  });

  if (!refreshed) refreshed = "none";
  process.stdout.write(`CAPTCHA refresh (${refreshed})\n`);

  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(350);
    const src = await captchaImageSrc(page);
    if (src && src !== beforeSrc) {
      memo.lastSrc = src;
      delete memo.signature;
      delete memo.guess;
      break;
    }
  }

  await page.locator("#captchaImage").scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(1200);
  return true;
}

async function refreshCaptchaImage(page, memo) {
  return resetCaptchaAfterFailure(page, memo || {});
}

async function submitOnce(page, { guess, maximizeWindow }) {
  if (typeof maximizeWindow === "function") {
    await maximizeWindow(page).catch(() => {});
    await page.waitForTimeout(400);
  }
  const pageOk = await clickSearchButton(page);
  if (pageOk) {
    process.stdout.write(`CAPTCHA auto-submit via #btnSearch (guess "${guess || "?"}")\n`);
    return { ok: true, via: "page" };
  }
  process.stdout.write("TG Search button not found; trying screen-region-capture…\n");
  const screen = runScreenSubmit();
  if (screen.ok) {
    process.stdout.write(`CAPTCHA auto-submit via screen-region-capture (guess "${guess || "?"}")\n`);
    return { ok: true, via: "screen-region-capture" };
  }
  return { ok: false, error: screen.error || "no Search button" };
}

async function solveCaptchaWithRetries(page, { memo = {}, maximizeWindow, notify, clickSearch = true } = {}) {
  if (!ENABLED) return { ok: false, skipped: true, reason: "TG_CAPTCHA_AUTO_SUBMIT=0" };

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    if (await searchResultsReady(page)) {
      return { ok: true, via: "already-results", attempt };
    }

    if (attempt > 1) {
      await resetCaptchaAfterFailure(page, memo);
    } else {
      memo.lastSrc = await captchaImageSrc(page);
    }

    const guess = await prefillCaptcha(page, memo).catch(() => "");
    if (!guess) {
      process.stdout.write(
        `CAPTCHA attempt ${attempt}/${MAX_RETRIES}: no guess (OCR empty — fix in Chrome or wait for retry)\n`,
      );
      if (attempt === 1) await resetCaptchaAfterFailure(page, memo);
      await page.waitForTimeout(1200);
      if (!(await captchaStillVisible(page)) && (await searchResultsReady(page))) {
        return { ok: true, via: "manual", attempt };
      }
      continue;
    }

    if (typeof notify === "function") {
      notify("CAPTCHA auto-submit", `Attempt ${attempt}/${MAX_RETRIES}: "${guess}" — clicking Search.`);
    }
    process.stdout.write(`CAPTCHA attempt ${attempt}/${MAX_RETRIES}: "${guess}"\n`);

    if (clickSearch) {
      await submitOnce(page, { guess, maximizeWindow });
      await waitForSearchResults(page, 45_000);
    }

    if (await searchResultsReady(page)) {
      process.stdout.write(`CAPTCHA/search OK on attempt ${attempt}\n`);
      if (typeof notify === "function") notify("CAPTCHA solved", `Search succeeded on attempt ${attempt}.`);
      return { ok: true, via: "search", attempt, guess };
    }

    const diag = await diagnoseSearchState(page);
    process.stdout.write(
      `CAPTCHA attempt ${attempt} diagnosis: loading=${diag.likelyStillLoading} invalid=${diag.invalidCaptcha} rows=${diag.dataRowCount} validation=${JSON.stringify(diag.validationErrors)}\n`,
    );

    if (diag.likelyStillLoading) {
      const extra = await waitForSearchResults(page, 30_000);
      if (extra && (await searchResultsReady(page))) {
        return { ok: true, via: "delayed_load", attempt, guess };
      }
    }

    if (diag.needsCaptchaReset) {
      process.stdout.write(`CAPTCHA attempt ${attempt}: portal reported invalid — new image\n`);
      await resetCaptchaAfterFailure(page, memo);
      continue;
    }

    if (diag.hasResults) {
      return { ok: true, via: "search", attempt, guess };
    }

    if (attempt < MAX_RETRIES) continue;
  }

  if (typeof notify === "function") {
    notify("CAPTCHA help", "Auto OCR failed — fix CAPTCHA in Chrome and click Search (up to 15 min).");
  }
  process.stdout.write(
    "\x07Fix CAPTCHA in Chrome and click Search. Waiting up to 15 minutes for results…\n",
  );
  if (typeof maximizeWindow === "function") await maximizeWindow(page).catch(() => {});
  const manualDeadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < manualDeadline) {
    if (page.isClosed()) break;
    if (await searchResultsReady(page)) {
      if (typeof notify === "function") notify("CAPTCHA solved", "Manual search completed.");
      return { ok: true, via: "manual", attempt: MAX_RETRIES + 1 };
    }
    await page.waitForTimeout(2000);
  }

  if (typeof notify === "function") {
    notify("CAPTCHA failed", `No search results after ${MAX_RETRIES} auto attempts and manual wait.`);
  }
  return { ok: false, error: `failed after ${MAX_RETRIES} attempts` };
}

module.exports = {
  solveCaptchaWithRetries,
  refreshCaptchaImage,
  resetCaptchaAfterFailure,
  ENABLED,
  MAX_RETRIES,
  CAPTURE_PS1,
};