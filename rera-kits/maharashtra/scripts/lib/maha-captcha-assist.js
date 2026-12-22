/**
 * CAPTCHA assist for the MahaRERA public view: read the #captcahCanvas image locally and type
 * the guess into the CAPTCHA box. It never presses Submit; the user checks the guess and
 * submits (or corrects it), so every CAPTCHA stays user-approved.
 *
 * The portal draws 6 spaced characters with ctx.font = "35px undefined" (the browser's default
 * serif). Each character is matched against reference glyphs drawn the same way in the same
 * browser; Tesseract is the fallback when the image does not split into 6 characters.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { PNG } = require("pngjs");

const TESSERACT =
  process.env.TESSERACT_PATH ||
  (fs.existsSync("C:\\Program Files\\Tesseract-OCR\\tesseract.exe")
    ? "C:\\Program Files\\Tesseract-OCR\\tesseract.exe"
    : "tesseract");
const CANVAS_SELECTOR = "#captcahCanvas";
const INPUT_SELECTOR = "input[placeholder*='CAPTCHA' i]";
const CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const CAPTCHA_FONT = "35px undefined";
const CAPTCHA_LENGTH = 6;
const INK_THRESHOLD = 120;

function decodeDataUrl(dataUrl) {
  return PNG.sync.read(Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
}

/** { width, height, mask } with 1 = dark ink, compositing transparency onto white. */
function toMask(png) {
  const mask = new Uint8Array(png.width * png.height);
  for (let p = 0; p < mask.length; p += 1) {
    const i = p << 2;
    const a = png.data[i + 3] / 255;
    const gray = (0.299 * png.data[i] + 0.587 * png.data[i + 1] + 0.114 * png.data[i + 2]) * a + 255 * (1 - a);
    mask[p] = gray < INK_THRESHOLD ? 1 : 0;
  }
  return { width: png.width, height: png.height, mask };
}

/** Column ranges containing ink, splitting where the blank gap is wider than `minGap`. */
function glyphColumns({ width, height, mask }, minGap = 3) {
  const runs = [];
  let start = -1;
  let lastInk = -1;
  for (let x = 0; x < width; x += 1) {
    let ink = false;
    for (let y = 0; y < height && !ink; y += 1) ink = mask[y * width + x] === 1;
    if (!ink) continue;
    if (start < 0) start = x;
    else if (x - lastInk > minGap) {
      runs.push([start, lastInk]);
      start = x;
    }
    lastInk = x;
  }
  if (start >= 0) runs.push([start, lastInk]);
  return runs;
}

/** Crop columns [x0, x1] to their ink bounding box. */
function cropGlyph(img, x0 = 0, x1 = img.width - 1) {
  let top = img.height;
  let bottom = -1;
  let left = x1;
  let right = x0;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (!img.mask[y * img.width + x]) continue;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  }
  if (bottom < 0) return null;
  const w = right - left + 1;
  const h = bottom - top + 1;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) mask[y * w + x] = img.mask[(top + y) * img.width + left + x];
  }
  return { w, h, mask };
}

/** Fraction of mismatched pixels after sampling `g` onto the template's grid, plus a size penalty. */
function glyphDistance(g, t) {
  let diff = 0;
  for (let y = 0; y < t.h; y += 1) {
    const gy = Math.min(g.h - 1, Math.floor((y * g.h) / t.h));
    for (let x = 0; x < t.w; x += 1) {
      const gx = Math.min(g.w - 1, Math.floor((x * g.w) / t.w));
      if (g.mask[gy * g.w + gx] !== t.mask[y * t.w + x]) diff += 1;
    }
  }
  const sizePenalty = (Math.abs(g.w - t.w) + Math.abs(g.h - t.h)) / Math.max(t.w + t.h, 1);
  return diff / (t.w * t.h) + sizePenalty;
}

/** Draw every candidate character with the portal's font in this browser and crop each one. */
async function buildTemplates(page) {
  const urls = await page.evaluate(
    ({ chars, font }) => {
      const out = {};
      for (const ch of chars) {
        const c = document.createElement("canvas");
        c.width = 80;
        c.height = 80;
        const ctx = c.getContext("2d");
        ctx.font = font;
        ctx.fillStyle = "#000";
        ctx.fillText(ch, 10, 55);
        out[ch] = c.toDataURL("image/png");
      }
      return out;
    },
    { chars: CHARSET, font: CAPTCHA_FONT },
  );
  return Object.entries(urls)
    .map(([ch, url]) => ({ ch, ...cropGlyph(toMask(decodeDataUrl(url))) }))
    .filter((t) => t.w);
}

function classify(glyph, templates) {
  let best = { ch: "", score: Infinity };
  for (const t of templates) {
    const score = glyphDistance(glyph, t);
    if (score < best.score) best = { ch: t.ch, score };
  }
  return best;
}

function tesseractLine(img) {
  const scale = 1;
  const pad = 20;
  const png = new PNG({ width: img.width * scale + pad * 2, height: img.height * scale + pad * 2 });
  png.data.fill(255);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      if (!img.mask[y * img.width + x]) continue;
      const di = ((y + pad) * png.width + x + pad) << 2;
      png.data[di] = png.data[di + 1] = png.data[di + 2] = 0;
    }
  }
  const file = path.join(os.tmpdir(), `maha-captcha-${process.pid}-${Date.now()}.png`);
  fs.writeFileSync(file, PNG.sync.write(png));
  try {
    const r = spawnSync(TESSERACT, [file, "stdout", "--psm", "7", "-c", `tessedit_char_whitelist=${CHARSET}`], {
      encoding: "utf8",
      timeout: 20_000,
    });
    return String(r.stdout || "").replace(/[^A-Z0-9]/g, "");
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/** Read a decoded captcha PNG; returns { guess, method, confidence }. */
function readCaptchaPng(png, templates) {
  const img = toMask(png);
  const runs = glyphColumns(img);
  if (templates?.length && runs.length === CAPTCHA_LENGTH) {
    const picks = runs.map(([x0, x1]) => classify(cropGlyph(img, x0, x1), templates));
    return {
      guess: picks.map((p) => p.ch).join(""),
      method: "template",
      worstScore: Math.max(...picks.map((p) => p.score)),
    };
  }
  return { guess: tesseractLine(img), method: "tesseract", worstScore: null };
}

/** Returns { guess, method, signature } for the CAPTCHA currently drawn on the page, or null. */
async function readCaptcha(page, memo = {}) {
  const dataUrl = await page
    .evaluate((sel) => document.querySelector(sel)?.toDataURL("image/png") || "", CANVAS_SELECTOR)
    .catch(() => "");
  if (!dataUrl) return null;
  if (!memo.templates) memo.templates = await buildTemplates(page).catch(() => []);
  const result = readCaptchaPng(decodeDataUrl(dataUrl), memo.templates);
  return { ...result, signature: `${dataUrl.length}:${dataUrl.slice(-64)}` };
}

/**
 * Type a guess into the CAPTCHA box once per new image, unless the user has already typed
 * something of their own. Never submits. Returns the guess, or "" when nothing was filled.
 */
async function prefillCaptcha(page, memo) {
  const read = await readCaptcha(page, memo);
  // A half-drawn canvas reads short; wait for the full image instead of filling a partial guess.
  if (!read || read.signature === memo.signature || read.guess.length !== CAPTCHA_LENGTH) return "";
  const current = await page.inputValue(INPUT_SELECTOR).catch(() => null);
  if (current == null) return "";
  if (current && current !== memo.guess) return "";
  memo.signature = read.signature;
  memo.guess = read.guess;
  if (!read.guess) return "";
  await page.fill(INPUT_SELECTOR, read.guess);
  return read.guess;
}

module.exports = { readCaptcha, readCaptchaPng, prefillCaptcha, buildTemplates };
