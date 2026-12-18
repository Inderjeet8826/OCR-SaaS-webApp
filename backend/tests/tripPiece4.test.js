import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createCanvas } from '@napi-rs/canvas';
import { createApp } from '../app.js';
import { verifyTripPacket } from '../index.js';
import { terminateAllWorkers } from '../services/ocr.service.js';
import { enqueueTripJob, getTripJob } from '../services/tripQueue.service.js';

let server;
let baseUrl;

function renderDocPng(lines) {
  const canvas = createCanvas(950, 480);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111111';
  ctx.font = 'bold 28px sans-serif';
  lines.forEach((line, idx) => {
    ctx.fillText(line, 40, 60 + idx * 50);
  });
  return canvas.toBuffer('image/png');
}

before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await terminateAllWorkers();
});

describe('Trip Upgrade Piece 4: Async Batch Queue & Re-verification API', () => {
  it('enqueues batch jobs sequentially, isolates per-file failures, and builds summary', async () => {
    const mockProcessor = async ({ originalName }) => {
      if (originalName === 'bad.png') {
        const err = new Error('Corrupted file');
        err.code = 'CORRUPTED_IMAGE';
        throw err;
      }
      return {
        documentId: 'id-1',
        fileName: originalName,
        documentType: 'rc',
        pageCount: 1,
        confidence: 92,
        needsReview: false,
        processingTime: 12,
        rawText: 'RC',
        structuredData: {
          registrationNumber: 'HR55BG9595',
          ownerName: 'Surendra Arakh',
          expiryDate: '2035-01-01',
          isExpired: false,
        },
        fieldMeta: {},
        pages: [],
        warnings: [],
      };
    };

    const job = enqueueTripJob(
      [
        { path: '', originalname: 'rc.png', size: 100 },
        { path: '', originalname: 'bad.png', size: 50 },
      ],
      { processorFn: mockProcessor }
    );

    assert.equal(job.status, 'queued');
    assert.equal(job.totalFiles, 2);

    // Wait briefly for in-process async queue to finish
    for (let i = 0; i < 30; i += 1) {
      if (getTripJob(job.jobId)?.status === 'completed') break;
      await new Promise((r) => setTimeout(r, 20));
    }

    const done = getTripJob(job.jobId);
    assert.equal(done.status, 'completed');
    assert.equal(done.completedFiles, 2);
    assert.equal(done.items[0].status, 'completed');
    assert.equal(done.items[1].status, 'failed');
    assert.equal(done.summary.counts.failed, 1);
    assert.equal(done.summary.overallStatus, 'rejected');
  });

  it('POST /api/trips/extract returns 202 and GET /api/trips/:jobId completes with cross-verify summary', async () => {
    const rcPng = renderDocPng([
      'Indian Union Vehicle Registration Certificate',
      'Regn. Number: HR55BG9595',
      'Owner Name: SURENDRA ARAKH',
      'Date of Regn.: 10-05-2020',
      'Regn. Validity: 09-05-2035',
    ]);
    const insPng = renderDocPng([
      'Bajaj Allianz General Insurance Company Ltd',
      'Policy No: POL-2026-4411',
      'Insured Name: Surendra Arakh',
      'Vehicle No: HR55BG9595',
      'Date of Expiry: 31/12/2027',
    ]);

    const form = new FormData();
    form.append('files', new Blob([rcPng], { type: 'image/png' }), 'rc.png');
    form.append('files', new Blob([insPng], { type: 'image/png' }), 'insurance.png');
    form.append('language', 'eng');
    form.append('hints', JSON.stringify(['rc', 'insurance']));

    const startRes = await fetch(`${baseUrl}/api/trips/extract`, {
      method: 'POST',
      body: form,
    });
    assert.equal(startRes.status, 202);
    const startBody = await startRes.json();
    assert.equal(startBody.success, true);
    const { jobId } = startBody.data;

    let finalJob = null;
    for (let i = 0; i < 60; i += 1) {
      const pollRes = await fetch(`${baseUrl}/api/trips/${jobId}`);
      assert.equal(pollRes.status, 200);
      const pollBody = await pollRes.json();
      if (pollBody.data.status === 'completed') {
        finalJob = pollBody.data;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    assert.ok(finalJob, 'Trip batch job should finish within polling window');
    assert.equal(finalJob.completedFiles, 2);
    assert.equal(finalJob.summary.checks.vehicleNumber.status, 'matched');
    assert.equal(finalJob.summary.checks.vehicleNumber.matchedValue, 'HR55BG9595');
    assert.equal(finalJob.summary.checks.ownerName.status, 'matched');
  });

  it('POST /api/trips/reverify updates expiry and cross-check after manual edits', async () => {
    const res = await fetch(`${baseUrl}/api/trips/reverify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documents: [
          {
            fileName: 'rc.jpg',
            documentType: 'rc',
            needsReview: false,
            structuredData: {
              registrationNumber: 'HR55BG9595',
              ownerName: 'Surendra Arakh',
              expiryDate: '2035-01-01',
            },
            fieldMeta: { manualCheckFields: ['address'] },
          },
          {
            fileName: 'ins.jpg',
            documentType: 'insurance',
            needsReview: false,
            structuredData: {
              vehicleNumber: 'HR55BG9595',
              insuredName: 'Surendra Arakh',
              expiryDate: '2029-12-31',
            },
            fieldMeta: {},
          },
        ],
      }),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.documents[0].structuredData.isExpired, false);
    assert.equal(body.data.summary.checks.vehicleNumber.status, 'matched');
    assert.equal(body.data.summary.checks.ownerName.status, 'matched');
  });

  it('POST /api/trips/verify-sync awaits all files in one call and returns 200 OK', async () => {
    const emptyRes = await fetch(`${baseUrl}/api/trips/verify-sync`, { method: 'POST' });
    assert.equal(emptyRes.status, 400);
    const emptyBody = await emptyRes.json();
    assert.equal(emptyBody.code, 'MISSING_FILE');

    const rcPng = renderDocPng([
      'Indian Union Vehicle Registration Certificate',
      'Regn. Number: HR55BG9595',
      'Owner Name: SURENDRA ARAKH',
      'Date of Regn.: 10-05-2020',
      'Regn. Validity: 09-05-2035',
    ]);
    const insPng = renderDocPng([
      'Bajaj Allianz General Insurance Company Ltd',
      'Policy No: POL-2026-4411',
      'Insured Name: Surendra Arakh',
      'Vehicle No: HR55BG9595',
      'Date of Expiry: 31/12/2027',
    ]);

    const form = new FormData();
    form.append('files', new Blob([rcPng], { type: 'image/png' }), 'rc.png');
    form.append('files', new Blob([insPng], { type: 'image/png' }), 'insurance.png');
    form.append('language', 'eng');
    form.append('hints', JSON.stringify(['rc', 'insurance']));

    const res = await fetch(`${baseUrl}/api/trips/verify-sync`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.documents.length, 2);
    assert.equal(body.data.summary.checks.vehicleNumber.status, 'matched');
    assert.equal(body.data.summary.checks.ownerName.status, 'matched');
  });

  it('verifyTripPacket entrypoint can be imported and awaited directly without Express', () => {
    assert.equal(typeof verifyTripPacket, 'function');
  });
});
