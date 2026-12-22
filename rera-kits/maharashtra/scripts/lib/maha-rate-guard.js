/**
 * Shared rate-limit guard for parallel MahaRERA fetching.
 *
 * Every API/DMS response reports its status here. When rejections (429, or 401 / "DDoS"
 * text while the session token is still valid) cluster, all workers pause, then concurrency
 * is halved. If the portal keeps rejecting at concurrency 1, the run aborts cleanly so
 * progress is saved and the same command can be re-run later.
 */
const fs = require("fs");
const path = require("path");

const WINDOW_MS = 60_000;
const TRIP_THRESHOLD = Number(process.env.MAHA_RATE_TRIP || "8");
const COOLDOWN_MS = Number(process.env.MAHA_RATE_COOLDOWN_MS || "90000");
const MAX_TRIPS_AT_MIN = 3;
/** Quiet period after which a reduced concurrency / rate steps back up. */
const RAMP_UP_AFTER_MS = 10 * 60_000;
const LOG_FILE = path.join(__dirname, "..", "..", "lists", "maha-rate-guard-log.jsonl");

class RateLimitAbort extends Error {
  constructor(message) {
    super(message);
    this.name = "RateLimitAbort";
  }
}

const state = {
  concurrency: Number(process.env.MAHA_CONCURRENCY || "4"),
  maxConcurrency: Number(process.env.MAHA_CONCURRENCY || "4"),
  /** Global cap on requests/second across all workers. */
  rps: Number(process.env.MAHA_MAX_RPS || "6"),
  maxRps: Number(process.env.MAHA_MAX_RPS || "6"),
  rejections: [],
  pausedUntil: 0,
  lastTripAt: 0,
  nextSlotAt: 0,
  tripsAtMin: 0,
  totalTrips: 0,
  aborted: false,
};

function setLimits({ concurrency, rps }) {
  if (concurrency) state.concurrency = state.maxConcurrency = Math.max(1, concurrency);
  if (rps) state.rps = state.maxRps = Math.max(1, rps);
}

function isRateLimited(status, text = "") {
  return status === 429 || /DDoS|short time|too many requests/i.test(String(text));
}

function log(msg) {
  process.stdout.write(`[rate-guard] ${msg}\n`);
  if (/rejecting|blocking|stopping|logged out/.test(msg)) require("./maha-notify").notify("Portal problem", msg);
}

/**
 * Record one response. Pass sessionValid=false for 401s caused by an expired token.
 * `context` (endpoint / file) is written to lists/maha-rate-guard-log.jsonl for diagnosis.
 */
function record(status, text = "", sessionValid = true, context = "") {
  const rejected = isRateLimited(status, text) || (status === 401 && sessionValid);
  if (!rejected) return;
  const now = Date.now();
  try {
    fs.appendFileSync(
      LOG_FILE,
      `${JSON.stringify({ at: new Date(now).toISOString(), status, text: String(text).slice(0, 120), context, rps: state.rps, concurrency: state.concurrency })}\n`,
    );
  } catch {
    /* logging is best-effort */
  }
  state.rejections = state.rejections.filter((t) => now - t < WINDOW_MS);
  state.rejections.push(now);
  if (state.rejections.length < TRIP_THRESHOLD || now < state.pausedUntil) return;

  state.rejections = [];
  state.totalTrips += 1;
  state.lastTripAt = now;
  state.pausedUntil = now + COOLDOWN_MS;
  if (state.concurrency > 1 || state.rps > 2) {
    state.concurrency = Math.max(1, Math.floor(state.concurrency / 2));
    state.rps = Math.max(2, Math.floor(state.rps / 2));
    log(`portal rejecting requests: pausing ${COOLDOWN_MS / 1000}s, concurrency -> ${state.concurrency}, max ${state.rps} req/s`);
    return;
  }
  state.tripsAtMin += 1;
  if (state.tripsAtMin >= MAX_TRIPS_AT_MIN) {
    state.aborted = true;
    log("still rejected at concurrency 1: stopping. Progress is saved; re-run the same command later to resume.");
    return;
  }
  log(`portal rejecting requests at concurrency 1: pausing ${COOLDOWN_MS / 1000}s (${state.tripsAtMin}/${MAX_TRIPS_AT_MIN})`);
}

function maybeRampUp(now) {
  if (!state.lastTripAt || now - state.lastTripAt < RAMP_UP_AFTER_MS) return;
  if (state.concurrency >= state.maxConcurrency && state.rps >= state.maxRps) return;
  state.concurrency = Math.min(state.maxConcurrency, state.concurrency + 1);
  state.rps = Math.min(state.maxRps, state.rps + 1);
  state.lastTripAt = now;
  state.tripsAtMin = 0;
  log(`quiet for ${RAMP_UP_AFTER_MS / 60000} min: concurrency -> ${state.concurrency}, max ${state.rps} req/s`);
}

/** Wait out any pause and take a request slot under the global rate; throw if aborted. */
async function gate() {
  for (;;) {
    if (state.aborted) throw new RateLimitAbort("rate limit: run stopped to protect access");
    const now = Date.now();
    maybeRampUp(now);
    const wait = state.pausedUntil - now;
    if (wait <= 0) break;
    await new Promise((r) => setTimeout(r, Math.min(wait, 5000)));
  }
  const now = Date.now();
  const slot = Math.max(now, state.nextSlotAt);
  state.nextSlotAt = slot + 1000 / state.rps;
  if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
}

/** A project that saw rejections or a lost session is retried rather than marked done. */
function snapshot() {
  return `${state.totalTrips}:${state.sessionLosses || 0}`;
}

function noteSessionLost(context) {
  state.sessionLosses = (state.sessionLosses || 0) + 1;
  log(`portal session logged out (${context}): renewing the session; affected projects will be retried`);
}

/**
 * DMS (PDF download) lane. The download service blocks bursts (15+ downloads/min trips it
 * within minutes) but tolerates a steady ~6-8/min for hours, so downloads run one at a time
 * with a fixed start-to-start interval, creep faster only after long clean stretches, and a
 * block triggers a long cooldown on the lane before retrying the same file.
 */
const DMS_BASE_GAP_MS = Number(process.env.MAHA_DMS_GAP_MS || "7500");
const DMS_MIN_GAP_MS = Number(process.env.MAHA_DMS_MIN_GAP_MS || "5500");
const DMS_MAX_GAP_MS = 20_000;
const DMS_CLEAN_BEFORE_FASTER = 80;
const DMS_FIRST_COOLDOWN_MS = Number(process.env.MAHA_DMS_COOLDOWN_MS || "300000");
const DMS_MAX_COOLDOWN_MS = 20 * 60_000;
const DMS_MAX_CONSECUTIVE_BLOCKS = 4;

const dms = {
  gapMs: DMS_BASE_GAP_MS,
  nextAt: 0,
  tail: Promise.resolve(),
  blockedUntil: 0,
  consecutiveBlocks: 0,
  cleanSinceAdjust: 0,
};

/** Serialize downloads and enforce the gap; returns a release function. */
async function dmsAcquire() {
  let release;
  const prev = dms.tail;
  dms.tail = new Promise((r) => {
    release = r;
  });
  await prev;
  for (;;) {
    if (state.aborted) {
      release();
      throw new RateLimitAbort("rate limit: run stopped to protect access");
    }
    const wait = Math.max(dms.blockedUntil, dms.nextAt) - Date.now();
    if (wait <= 0) break;
    await new Promise((r) => setTimeout(r, Math.min(wait, 5000)));
  }
  dms.nextAt = Date.now() + dms.gapMs;
  return () => release();
}

function dmsOk() {
  markProgress();
  dms.consecutiveBlocks = 0;
  dms.cleanSinceAdjust += 1;
  if (dms.cleanSinceAdjust >= DMS_CLEAN_BEFORE_FASTER && dms.gapMs > DMS_MIN_GAP_MS) {
    dms.gapMs = Math.max(DMS_MIN_GAP_MS, Math.round(dms.gapMs * 0.93));
    dms.cleanSinceAdjust = 0;
    log(`downloads clean: one every ${(dms.gapMs / 1000).toFixed(1)}s (${(60000 / dms.gapMs).toFixed(1)}/min)`);
  }
}

function dmsBlocked(status, text, context) {
  try {
    fs.appendFileSync(
      LOG_FILE,
      `${JSON.stringify({ at: new Date().toISOString(), status, text: String(text).slice(0, 120), context, lane: "dms", gapMs: dms.gapMs })}\n`,
    );
  } catch {
    /* logging is best-effort */
  }
  dms.consecutiveBlocks += 1;
  dms.cleanSinceAdjust = 0;
  if (dms.consecutiveBlocks > DMS_MAX_CONSECUTIVE_BLOCKS) {
    state.aborted = true;
    log("downloads still blocked after repeated cooldowns: stopping. Progress is saved; re-run the same command later.");
    return;
  }
  const cooldown = Math.min(DMS_MAX_COOLDOWN_MS, DMS_FIRST_COOLDOWN_MS * 2 ** (dms.consecutiveBlocks - 1));
  dms.blockedUntil = Date.now() + cooldown;
  dms.gapMs = Math.min(DMS_MAX_GAP_MS, Math.round(dms.gapMs * 1.3));
  log(
    `download server blocking (DDoS): cooling down ${Math.round(cooldown / 60000)} min, then one every ${(dms.gapMs / 1000).toFixed(1)}s (${dms.consecutiveBlocks}/${DMS_MAX_CONSECUTIVE_BLOCKS})`,
  );
}

/** Any completed request counts as activity for the stall watchdog. */
function touch() {
  state.lastActivityAt = Date.now();
}

/** Remember the latest request failure so a stall report can say what went wrong. */
function noteError(context, err) {
  state.lastError = { at: new Date().toISOString(), context, message: String(err?.message || err).slice(0, 300) };
}

/** A project finished, a file was saved, or the run is waiting on the user (CAPTCHA). */
function markProgress() {
  state.lastProgressAt = Date.now();
}

/** Milliseconds with no real progress, not counting a planned cooldown. */
function progressIdleMs() {
  return Date.now() - Math.max(state.lastProgressAt || Date.now(), dms.blockedUntil, state.pausedUntil);
}

/** Milliseconds with no completed request, not counting a planned download cooldown. */
function idleMs() {
  return Date.now() - Math.max(state.lastActivityAt || Date.now(), dms.blockedUntil, state.pausedUntil);
}

/** Reject if `promise` does not settle in `ms` (guards page.evaluate calls that never return). */
function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout after ${ms / 1000}s: ${what}`)), ms);
    }),
  ])
    .catch((err) => {
      noteError(what, err);
      throw err;
    })
    .finally(() => clearTimeout(timer));
}

module.exports = {
  noteSessionLost,
  touch,
  noteError,
  idleMs,
  markProgress,
  progressIdleMs,
  withTimeout,
  record,
  gate,
  snapshot,
  isRateLimited,
  setLimits,
  state,
  RateLimitAbort,
  dmsAcquire,
  dmsOk,
  dmsBlocked,
};
