import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../app.js';

let server;
let baseUrl;

before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('Piece 1: Backend API foundation', () => {
  it('GET /api/health returns service status and config', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.status, 'ok');
    assert.equal(body.data.service, 'doclens-backend');
    assert.equal(body.data.databaseEnabled, false);
  });

  it('POST /api/ocr/extract without file returns 400 MISSING_FILE', async () => {
    const res = await fetch(`${baseUrl}/api/ocr/extract`, { method: 'POST' });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'MISSING_FILE');
  });

  it('POST /api/ocr/extract with spoofed MIME/signature returns 415', async () => {
    const form = new FormData();
    form.append(
      'file',
      new Blob(['not actually a png'], { type: 'image/png' }),
      'fake.png'
    );
    const res = await fetch(`${baseUrl}/api/ocr/extract`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 415);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.equal(body.code, 'UNSUPPORTED_FILE_TYPE');
  });
});
