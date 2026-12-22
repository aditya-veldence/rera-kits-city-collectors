const { solveCaptchaWithRetries } = require("./tg-captcha-auto");

async function launchPortalBrowser() {
  const { chromium } = require("playwright");
  const headless = process.env.TG_HEADLESS === "1";
  const browser = await chromium.launch({
    headless,
    channel: process.env.TG_CHROME === "0" ? undefined : "chrome",
    args: headless
      ? []
      : [
          "--start-maximized",
          "--disable-background-timer-throttling",
          "--disable-backgrounding-occluded-windows",
          "--disable-renderer-backgrounding",
        ],
  });
  const context = await browser.newContext(headless ? {} : { viewport: null });
  const page = await context.newPage();
  return { browser, context, page };
}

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

/**
 * Prepare the public search form: district + optional project type.
 */
async function prepareSearchForm(page, { districtLabel, projectType }) {
  await page.goto(require("./tg-paths").SEARCH_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(1500);

  const advanced = page.locator("#btnAdvance, input[name='btnAdvance']");
  if (await advanced.count()) {
    await advanced.first().click();
    await page.waitForTimeout(600);
  }

  if (districtLabel) {
    await page.selectOption("#District", { label: districtLabel });
    await page.waitForTimeout(800);
  }

  if (projectType) {
    let selected = await page.selectOption("#PType", { label: projectType }).catch(() => null);
    if (!selected?.length) {
      selected = await page
        .selectOption("#PType", { label: new RegExp(`^${String(projectType).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") })
        .catch(() => null);
    }
    if (!selected?.length) {
      process.stdout.write(`warn: project type "${projectType}" not selected\n`);
    }
    await page.waitForTimeout(400);
  }

  const promoter = page.locator("#Promoter");
  if (await promoter.count()) await promoter.check().catch(() => {});

  await page.waitForSelector("#captchaImage", { timeout: 30_000 });
}

/**
 * Solve CAPTCHA and click Search. Returns when results grid updates or empty result is shown.
 */
async function submitSearchWithCaptcha(page, { notify } = {}) {
  const { notify: defaultNotify } = require("./tg-notify");
  const useNotify = notify || defaultNotify;

  const solved = await solveCaptchaWithRetries(page, {
    memo: {},
    maximizeWindow,
    notify: useNotify,
    clickSearch: true,
  });
  if (!solved.ok) {
    throw new Error(solved.error || "CAPTCHA not cleared — correct it in Chrome and click Search");
  }
  await page.waitForTimeout(1500);
  return solved;
}

module.exports = {
  launchPortalBrowser,
  maximizeWindow,
  ping,
  prepareSearchForm,
  submitSearchWithCaptcha,
};