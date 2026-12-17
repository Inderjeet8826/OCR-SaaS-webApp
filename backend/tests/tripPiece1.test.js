import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';

describe('Trip Upgrade Piece 1: Rate limiting middleware', () => {
  it('enforces max requests per window with 429 RATE_LIMIT_EXCEEDED and Retry-After', async () => {
    const app = express();
    app.post('/test', createRateLimiter({ windowMs: 60_000, max: 2 }), (_req, res) => {
      res.status(200).json({ ok: true });
    });

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const r1 = await fetch(`${baseUrl}/test`, { method: 'POST' });
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get('x-ratelimit-remaining'), '1');

      const r2 = await fetch(`${baseUrl}/test`, { method: 'POST' });
      assert.equal(r2.status, 200);
      assert.equal(r2.headers.get('x-ratelimit-remaining'), '0');

      const r3 = await fetch(`${baseUrl}/test`, { method: 'POST' });
      assert.equal(r3.status, 429);
      const body = await r3.json();
      assert.equal(body.success, false);
      assert.equal(body.code, 'RATE_LIMIT_EXCEEDED');
      assert.ok(Number(r3.headers.get('retry-after')) >= 1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
