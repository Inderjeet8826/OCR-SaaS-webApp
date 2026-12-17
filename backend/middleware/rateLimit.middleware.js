/**
 * Lightweight in-memory sliding-window rate limiter per client IP.
 * Protects OCR & Vision API endpoints from burst abuse without Redis.
 */
export function createRateLimiter({
  windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
  max = Number(process.env.RATE_LIMIT_MAX_OCR || 30),
} = {}) {
  const hits = new Map();

  return function rateLimitMiddleware(req, res, next) {
    // Allow disabling explicitly in automated unit suites when needed
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      return next();
    }

    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const windowStart = now - windowMs;

    const recent = (hits.get(key) || []).filter((ts) => ts > windowStart);

    if (recent.length >= max) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((recent[0] + windowMs - now) / 1000)
      );
      res.set('Retry-After', String(retryAfterSec));
      res.set('X-RateLimit-Limit', String(max));
      res.set('X-RateLimit-Remaining', '0');
      return res.status(429).json({
        success: false,
        message: `Rate limit exceeded. Please wait ${retryAfterSec}s before uploading more documents.`,
        code: 'RATE_LIMIT_EXCEEDED',
      });
    }

    recent.push(now);
    hits.set(key, recent);

    // Opportunistic cleanup so stale IPs don't accumulate
    if (hits.size > 500) {
      for (const [ip, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= windowStart)) {
          hits.delete(ip);
        }
      }
    }

    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(Math.max(0, max - recent.length)));
    return next();
  };
}
