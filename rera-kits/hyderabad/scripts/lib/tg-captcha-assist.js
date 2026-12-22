/**
 * TG-RERA search CAPTCHA: image #captchaImage, input #Captcha.
 * Tesseract on a PNG screenshot (no Submit — tg-captcha-auto clicks Search).
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { TMP_DIR, ensureDataDirs } = require("./tg-paths");

const TESSERACT =
  process.env.TESSERACT_PATH ||
  (fs.existsSync("C:\\Program Files\\Tesseract-OCR\\tesseract.exe")
    ? "C:\\Program Files\\Tesseract-OCR\\tesseract.exe"
    : "tesseract");

const IMG_SELECTOR = "#captchaImage";
const INPUT_SELECTOR = "#Captcha";
const CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function tesseractFile(file) {
  const r = spawnSync(
    TESSERACT,
    [file, "stdout", "--psm", "8", "-c", `tessedit_char_whitelist=${CHARSET}`],
    { encoding: "utf8", timeout: 25_000 },
  );
  return String(r.stdout || "")
    .replace(/[^A-Za-z0-9]/g, "")
    .trim();
}

async function captchaImageSignature(page) {
  const src = await page.getAttribute(IMG_SELECTOR, "src").catch(() => "");
  return src || "";
}

/** Screenshot the captcha image element and run Tesseract. */
async function readCaptcha(page, memo = {}) {
  const img = page.locator(IMG_SELECTOR);
  if (!(await img.count())) return null;
  await page
    .waitForFunction(
      () => {
        const el = document.querySelector("#captchaImage");
        return el && el.complete && el.naturalWidth > 20 && el.naturalHeight > 10;
      },
      { timeout: 15_000 },
    )
    .catch(() => {});
  const signature = await captchaImageSignature(page);
  if (!signature) return null;

  ensureDataDirs();
  const file = path.join(TMP_DIR, `tg-captcha-${process.pid}-${Date.now()}.png`);
  try {
    await img.screenshot({ path: file });
    const raw = tesseractFile(file);
    let guess = raw;
    if (guess.length > 8) guess = guess.slice(0, 8);
    if (guess.length < 4) {
      return { guess: "", signature, method: "tesseract-short" };
    }
    return { guess, signature, method: "tesseract" };
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function prefillCaptcha(page, memo) {
  await page.locator(IMG_SELECTOR).scrollIntoViewIfNeeded().catch(() => {});
  const read = await readCaptcha(page, memo);
  if (!read || !read.guess) return "";
  if (read.signature === memo.signature) return "";
  const current = await page.inputValue(INPUT_SELECTOR).catch(() => null);
  if (current == null) return "";
  if (current && current !== memo.guess && current.length >= 4) return current;
  memo.signature = read.signature;
  memo.guess = read.guess;
  await page.fill(INPUT_SELECTOR, "");
  await page.fill(INPUT_SELECTOR, read.guess);
  return read.guess;
}

module.exports = { readCaptcha, prefillCaptcha };