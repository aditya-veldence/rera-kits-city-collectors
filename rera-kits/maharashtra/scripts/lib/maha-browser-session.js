const { PUBLIC_API_BASE } = require("./maha-public-api");
const rateGuard = require("./maha-rate-guard");
const { notify } = require("./maha-notify");
const { solveCaptchaWithRetries } = require("./maha-captcha-auto");

const CAPTCHA_REPROMPT_MS = 15 * 60 * 1000;

/**
 * Headful Chrome, maximized, with background throttling off: requests run inside the page,
 * so Chrome must not pause it when the window is minimized or covered.
 */
async function launchPortalBrowser() {
  const { chromium } = require("playwright");
  const browser = await chromium.launch({
    headless: false,
    channel: "chrome",
    args: [
      "--start-maximized",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();
  return { browser, page };
}

/**
 * The portal's page logs itself out (navigates to /login/ and clears sessionStorage) well
 * before the access token it issued expires, so keep a copy of the token and use it until
 * its own exp. If the server rejects it after a logout, the session is treated as lost.
 */
let sessionToken = null;

async function captureSessionToken(page) {
  const token = await page
    .evaluate(() => JSON.parse(sessionStorage.getItem("tokens") || "null")?.accessToken || null)
    .catch(() => null);
  if (token) sessionToken = token;
  return token;
}

function sessionTokenSecondsLeft() {
  if (!sessionToken) return -1;
  try {
    const claims = JSON.parse(Buffer.from(sessionToken.split(".")[1], "base64url").toString("utf8"));
    return claims.exp - Math.floor(Date.now() / 1000);
  } catch {
    return -1;
  }
}

function isLoggedOut(page) {
  try {
    return /\/login/i.test(page.url());
  } catch {
    return false;
  }
}

/** Drop the cached token after the server rejects it on a logged-out page; forces a renewal. */
function markSessionLost(context) {
  if (!sessionToken) return;
  sessionToken = null;
  rateGuard.noteSessionLost(context);
}

/** Audible Windows ping (works even when the terminal is hidden). */
function ping(kind) {
  const tones = { filled: "[console]::beep(880,250)", maximised: "[console]::beep(1320,180);[console]::beep(1320,180)" };
  try {
    require("child_process")
      .spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", tones[kind] || tones.filled], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      })
      .unref();
  } catch {
    process.stdout.write("\x07");
  }
}

/** Restore, maximize and focus the Chrome window that holds `page`. */
async function maximizeWindow(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "maximized" } });
  } finally {
    await cdp.detach().catch(() => {});
  }
  await page.bringToFront();
}

async function waitForPublicView(page, timeoutMs) {
  let deadline = Date.now() + timeoutMs;
  let prompted = false;
  const captchaMemo = {};
  let lastGuess = "";
  let lastAlertAt = Date.now();
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const t = document.body?.innerText || "";
      return {
        ok: t.includes("Date of Registration") || t.includes("Project Details"),
        captcha: Boolean(document.querySelector("input[placeholder*='CAPTCHA' i]")),
      };
    });
    if (state.ok) {
      await captureSessionToken(page);
      return true;
    }
    if (state.captcha && !prompted) {
      prompted = true;
      deadline = Math.max(deadline, Date.now() + CAPTCHA_REPROMPT_MS);
      process.stdout.write("\x07Session expired: solve the CAPTCHA in Chrome to continue (waiting up to 15 min)…\n");
    }
    if (state.captcha && Date.now() - lastAlertAt > 8_000) {
      lastAlertAt = Date.now();
      const shown = await maximizeWindow(page).then(() => true, () => false);
      if (shown) {
        await page.waitForTimeout(300);
        ping("maximised");
        process.stdout.write("Chrome window maximised and brought to front.\n");
      }
      const solved = await solveCaptchaWithRetries(page, {
        memo: captchaMemo,
        maximizeWindow,
        notify,
      });
      if (solved.ok) {
        lastGuess = solved.guess || lastGuess;
        await captureSessionToken(page);
        continue;
      }
    }
    await page.waitForTimeout(1500);
  }
  return false;
}

const WATCH_EVERY_MS = 20_000;
const REALERT_MS = 3 * 60_000;
const RENEW_RETRY_MS = 5 * 60_000;

/**
 * Runs for the whole fetch: whenever a CAPTCHA is on screen (or the session token has run out,
 * which only a CAPTCHA renews), pre-fill it, bring Chrome to the front, then auto-click Submit
 * via screen-region-capture (in-page fallback). Time spent retrying is not a stall.
 * Returns a stop function.
 */
function startCaptchaWatch(page, renewViewId) {
  const memo = {};
  let alertedAt = 0;
  let renewAt = 0;
  let busy = false;
  const tick = async () => {
    if (busy || page.isClosed()) return;
    busy = true;
    try {
      const state = await rateGuard.withTimeout(
        page.evaluate(() => {
          const t = document.body?.innerText || "";
          return {
            ok: t.includes("Date of Registration") || t.includes("Project Details"),
            captcha: Boolean(document.querySelector("input[placeholder*='CAPTCHA' i]")),
          };
        }),
        15_000,
        "captcha watch",
      ).catch(() => null);
      if (!state) return;
      if (state.captcha) {
        rateGuard.touch();
        rateGuard.markProgress();
        if (Date.now() - alertedAt < 8_000) return;
        alertedAt = Date.now();
        if (await maximizeWindow(page).then(() => true, () => false)) {
          await page.waitForTimeout(300);
          ping("maximised");
        }
        const solved = await solveCaptchaWithRetries(page, { memo, maximizeWindow, notify });
        if (solved.ok) {
          alertedAt = 0;
          await captureSessionToken(page);
        }
        return;
      }
      if (state.ok && alertedAt) {
        alertedAt = 0;
        await captureSessionToken(page);
        process.stdout.write("CAPTCHA solved: session renewed, continuing.\n");
        notify("CAPTCHA solved", "Session renewed, continuing downloads.");
        return;
      }
      if (sessionTokenSecondsLeft() <= 60 && Date.now() > renewAt) {
        renewAt = Date.now() + RENEW_RETRY_MS;
        process.stdout.write("Session token expired: opening a project page to get a fresh CAPTCHA.\n");
        sessionToken = null;
        rateGuard.noteSessionLost("token expired");
        await page
          .goto(`https://maharerait.maharashtra.gov.in/public/project/view/${renewViewId()}`, { waitUntil: "load", timeout: 60_000 })
          .catch(() => {});
      }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => {
    tick().catch(() => {});
  }, WATCH_EVERY_MS);
  return () => clearInterval(timer);
}

async function apiPost(page, pathSuffix, body) {
  await rateGuard.gate();
  const res = await rateGuard.withTimeout(page.evaluate(
    async ({ base, pathSuffix, body, fallbackToken }) => {
      // Mirrors the portal's HTTP interceptor (Bearer token from sessionStorage "tokens").
      const headers = { "Content-Type": "application/json", Accept: "application/json" };
      let tokenValid = false;
      try {
        const token = JSON.parse(sessionStorage.getItem("tokens") || "null")?.accessToken || fallbackToken;
        if (token) {
          headers.Authorization = `Bearer ${token}`;
          const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
          tokenValid = claims.exp * 1000 > Date.now();
        }
      } catch {
        /* no token */
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90_000);
      try {
        const res = await fetch(`${base}/${pathSuffix}`, {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        const text = await res.text();
        try {
          return { status: res.status, tokenValid, json: JSON.parse(text) };
        } catch {
          return { status: res.status, tokenValid, json: { raw: text.slice(0, 800) } };
        }
      } finally {
        clearTimeout(timer);
      }
    },
    { base: PUBLIC_API_BASE, pathSuffix, body, fallbackToken: sessionToken },
  ), 120_000, pathSuffix);
  rateGuard.touch();
  if (res.status === 401 && isLoggedOut(page)) {
    markSessionLost(pathSuffix);
    res.tokenValid = false;
  }
  rateGuard.record(res.status, res.json?.raw || "", res.tokenValid, `${pathSuffix} ${JSON.stringify(body).slice(0, 80)}`);
  return res;
}

function flattenScalars(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 2) return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    } else if (typeof v === "object" && !Array.isArray(v) && depth < 2) {
      Object.assign(out, flattenScalars(v, depth + 1));
    }
  }
  return out;
}

async function cookieHeaderFromPage(page) {
  const cookies = await page.context().cookies();
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

module.exports = {
  launchPortalBrowser,
  maximizeWindow,
  ping,
  getSessionToken: () => sessionToken,
  sessionTokenSecondsLeft,
  isLoggedOut,
  markSessionLost,
  waitForPublicView, startCaptchaWatch, apiPost, flattenScalars, cookieHeaderFromPage };
