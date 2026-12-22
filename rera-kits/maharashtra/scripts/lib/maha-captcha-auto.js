/**
 * Hands-off CAPTCHA: prefill (browser OCR) → Submit (in-page, then screen-region-capture).
 * On failure (CAPTCHA still showing), refresh the image and retry up to MAHA_CAPTCHA_RETRIES.
 *
 * Disable auto-submit with MAHA_CAPTCHA_AUTO_SUBMIT=0.
 */
const path = require("path");
const fs = require("fs");
const { spawnSync } = require("child_process");
const { prefillCaptcha } = require("./maha-captcha-assist");

const ENABLED = process.env.MAHA_CAPTCHA_AUTO_SUBMIT !== "0";
const MAX_RETRIES = Math.max(1, Number(process.env.MAHA_CAPTCHA_RETRIES || "4"));
const CAPTURE_PS1 =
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
  return page
    .evaluate(() => Boolean(document.querySelector("input[placeholder*='CAPTCHA' i]")))
    .catch(() => false);
}

async function publicViewOk(page) {
  return page
    .evaluate(() => {
      const t = document.body?.innerText || "";
      return t.includes("Date of Registration") || t.includes("Project Details");
    })
    .catch(() => false);
}

async function clickSubmitInPage(page) {
  return page
    .evaluate(() => {
      const buttons = [...document.querySelectorAll("button, input[type='submit'], a")];
      const btn = buttons.find((b) => /^submit$/i.test((b.textContent || b.value || "").trim()));
      if (!btn) return false;
      btn.click();
      return true;
    })
    .catch(() => false);
}

/** Click the portal's CAPTCHA refresh control so a new image is drawn. */
async function refreshCaptchaImage(page) {
  const clicked = await page
    .evaluate(() => {
      const canvas = document.querySelector("#captcahCanvas");
      if (!canvas) return false;
      // Refresh is usually the clickable sibling/icon next to the canvas.
      const root = canvas.parentElement || canvas;
      const icon =
        root.querySelector("[class*='refresh' i], [class*='reload' i], mat-icon, .fa-refresh, .fa-sync, svg") ||
        root.nextElementSibling ||
        root.parentElement?.querySelector("button, a, mat-icon, svg");
      if (icon) {
        icon.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        return true;
      }
      canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      return true;
    })
    .catch(() => false);
  if (clicked) await page.waitForTimeout(800);
  return clicked;
}

async function submitOnce(page, { guess, maximizeWindow }) {
  if (typeof maximizeWindow === "function") {
    await maximizeWindow(page).catch(() => {});
    await page.waitForTimeout(400);
  }
  const pageOk = await clickSubmitInPage(page);
  if (pageOk) {
    process.stdout.write(`CAPTCHA auto-submit via in-page button (guess "${guess || "?"}")\n`);
    return { ok: true, via: "page" };
  }
  process.stdout.write("CAPTCHA in-page Submit not found; trying screen-region-capture…\n");
  const screen = runScreenSubmit();
  if (screen.ok) {
    process.stdout.write(`CAPTCHA auto-submit via screen-region-capture (guess "${guess || "?"}")\n`);
    return { ok: true, via: "screen-region-capture" };
  }
  return { ok: false, error: screen.error || "no Submit button found" };
}

/**
 * Prefill + Submit, and if the CAPTCHA dialog is still there, refresh and retry.
 * `memo` is the same object used by prefillCaptcha (signature cleared on refresh).
 */
async function solveCaptchaWithRetries(page, { memo = {}, maximizeWindow, notify } = {}) {
  if (!ENABLED) return { ok: false, skipped: true, reason: "MAHA_CAPTCHA_AUTO_SUBMIT=0" };

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    if (await publicViewOk(page)) {
      return { ok: true, via: "already-open", attempt };
    }
    if (!(await captchaStillVisible(page))) {
      await page.waitForTimeout(500);
      if (await publicViewOk(page)) return { ok: true, via: "cleared", attempt };
    }

    // Force a new read each attempt after a refresh.
    if (attempt > 1) {
      delete memo.signature;
      delete memo.guess;
      await refreshCaptchaImage(page);
      await page.waitForTimeout(600);
    }

    const guess = await prefillCaptcha(page, memo).catch(() => "");
    if (!guess) {
      process.stdout.write(`CAPTCHA attempt ${attempt}/${MAX_RETRIES}: no 6-char guess yet\n`);
      await page.waitForTimeout(1200);
      continue;
    }

    if (typeof notify === "function") {
      notify("CAPTCHA auto-submit", `Attempt ${attempt}/${MAX_RETRIES}: pre-filled "${guess}" — clicking Submit.`);
    }
    process.stdout.write(`CAPTCHA attempt ${attempt}/${MAX_RETRIES}: "${guess}"\n`);

    const sub = await submitOnce(page, { guess, maximizeWindow });
    await page.waitForTimeout(2200);

    if (await publicViewOk(page)) {
      process.stdout.write(`CAPTCHA solved on attempt ${attempt}\n`);
      if (typeof notify === "function") notify("CAPTCHA solved", `Session renewed on attempt ${attempt}.`);
      return { ok: true, via: sub.via, attempt, guess };
    }
    if (!(await captchaStillVisible(page))) {
      // Dialog gone but content not ready yet — brief wait.
      for (let i = 0; i < 8; i += 1) {
        await page.waitForTimeout(500);
        if (await publicViewOk(page)) {
          if (typeof notify === "function") notify("CAPTCHA solved", `Session renewed on attempt ${attempt}.`);
          return { ok: true, via: sub.via || "cleared", attempt, guess };
        }
      }
    }

    process.stdout.write(`CAPTCHA attempt ${attempt} failed — refreshing and retrying\n`);
  }

  if (typeof notify === "function") {
    notify("CAPTCHA failed", `Could not clear CAPTCHA after ${MAX_RETRIES} attempts. Will keep trying.`);
  }
  return { ok: false, error: `failed after ${MAX_RETRIES} attempts` };
}

/** @deprecated prefer solveCaptchaWithRetries */
async function autoSubmitCaptcha(page, opts) {
  return solveCaptchaWithRetries(page, opts);
}

module.exports = {
  autoSubmitCaptcha,
  solveCaptchaWithRetries,
  refreshCaptchaImage,
  ENABLED,
  MAX_RETRIES,
  CAPTURE_PS1,
};
