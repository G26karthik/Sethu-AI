// Block E.1 — small, reusable retry-with-backoff PRIMITIVE (docs/DECISIONS.md
// section 12). This module deliberately contains ONLY the "try N times,
// wait between attempts" mechanics. The DEGRADATION POLICY — what happens
// once attempts are exhausted — is intentionally NOT here: it lives at each
// call site (dashboard/lib/gemini.js, dashboard/lib/twilioClient.js,
// dashboard/lib/intakePipeline.js's triggerForecast()), because
// docs/GAP-ANALYSIS.md is explicit that graceful degradation has to be
// defined per call site, not generically. Sharing the loop mechanics while
// keeping the fallback behavior call-site-specific is the split the brief
// asked for.
//
// No jitter, no circuit-breaker state — see docs/DECISIONS.md section 12 for
// why a classical tripped-open circuit breaker was judged unnecessary for
// this codebase's actual traffic pattern (a demo/pilot system, not a
// high-throughput one) and, more importantly, why a stateful in-memory
// circuit breaker doesn't actually work correctly across Vercel serverless
// invocations, which don't reliably share memory between calls.

/**
 * @template T
 * @param {() => Promise<T>} fn - the operation to attempt. Receives no
 *   arguments; close over whatever it needs.
 * @param {object} [options]
 * @param {number} [options.attempts=3] - total attempts, including the first
 *   (non-retry) one. attempts=3 means "1 try + 2 retries."
 * @param {number} [options.baseDelayMs=250] - delay before the SECOND
 *   attempt. Subsequent delays multiply by `factor`.
 * @param {number} [options.factor=2] - exponential backoff multiplier.
 * @param {(err: Error) => boolean} [options.isRetryable] - return false to
 *   stop retrying immediately for a given error (e.g. a deterministic
 *   failure a retry can't fix). Defaults to "always retryable."
 * @param {(err: Error, attempt: number) => void} [options.onRetry] - called
 *   right before sleeping ahead of a retry, for observability (this
 *   codebase's existing console.error/console.warn convention — see
 *   docs/DECISIONS.md section 12 on why structured logging/alerting itself
 *   is explicitly out of scope for this block).
 * @returns {Promise<T>}
 */
export async function withRetry(fn, options = {}) {
  const {
    attempts = 3,
    baseDelayMs = 250,
    factor = 2,
    isRetryable = () => true,
    onRetry = null,
  } = options;

  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const isLastAttempt = attempt === attempts;
      if (isLastAttempt || !isRetryable(err)) {
        throw err;
      }
      if (onRetry) onRetry(err, attempt);
      const delayMs = baseDelayMs * factor ** (attempt - 1);
      await sleep(delayMs);
    }
  }
  // Unreachable when attempts >= 1 (the loop above always returns or
  // throws) — every current call site passes a fixed attempts>=2. Guarded
  // anyway: attempts<=0 would otherwise `throw undefined` instead of a
  // legible error.
  throw lastErr ?? new Error(`withRetry called with attempts=${attempts} (must be >= 1)`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
