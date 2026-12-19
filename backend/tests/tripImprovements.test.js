import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createCanvas } from '@napi-rs/canvas';
import { createApp } from '../app.js';
import { extractDl } from '../extractors/dl.extractor.js';
import { extractRc } from '../extractors/rc.extractor.js';
import { verifyTripDocuments } from '../services/crossVerify.service.js';
import { runTripVerificationTask } from '../services/documentPipeline.service.js';
import { recognizeImage } from '../services/ocr.service.js';
import { extractDocumentWithVision } from '../services/visionFallback.service.js';

let server;
let baseUrl;

before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('Trip Improvements: DL-RC Check, Gemini Errors, Guards & Raw Text Reparse', () => {
  it('verifies DL vs RC name directly and catches mismatch when no hired driver slip exists', () => {
    const matchedSummary = verifyTripDocuments(
      [
        {
          fileName: 'dl.jpg',
          documentType: 'dl',
          structuredData: { holderName: 'Surendra Uttam Arakh', isExpired: false },
          fieldMeta: {},
        },
        {
          fileName: 'rc.jpg',
          documentType: 'rc',
          structuredData: {
            ownerName: 'SURENDRA ARAKH',
            registrationNumber: 'AN01Q6173',
            isExpired: false,
          },
          fieldMeta: {},
        },
      ],
      { referenceDate: '2026-12-17' }
    );
    assert.equal(matchedSummary.checks.dlRcName.status, 'matched');

    const mismatchSummary = verifyTripDocuments(
      [
        {
          fileName: 'dl.jpg',
          documentType: 'dl',
          structuredData: { holderName: 'Ramesh Kumar', isExpired: false },
          fieldMeta: {},
        },
        {
          fileName: 'rc.jpg',
          documentType: 'rc',
          structuredData: {
            ownerName: 'Surendra Arakh',
            registrationNumber: 'AN01Q6173',
            isExpired: false,
          },
          fieldMeta: {},
        },
      ],
      { referenceDate: '2026-12-17' }
    );
    assert.equal(mismatchSummary.checks.dlRcName.status, 'mismatch');
    assert.equal(mismatchSummary.overallStatus, 'rejected');
    assert.equal(mismatchSummary.documentVerdicts[0].verdict, 'mismatch');
    assert.equal(mismatchSummary.documentVerdicts[1].verdict, 'mismatch');
  });

  it('flags Gemini API failures in documentVerdicts and trip alerts', () => {
    const summary = verifyTripDocuments(
      [
        {
          fileName: 'bilty.jpg',
          documentType: 'trip_bilty',
          needsReview: true,
          gemini: {
            attempted: true,
            used: false,
            status: 'failed',
            model: null,
            error: 'Gemini API quota/rate limit exceeded (HTTP 429).',
            message: 'Gemini API failed',
          },
          structuredData: { biltyNumber: 'LR-101' },
          fieldMeta: {},
        },
      ],
      { referenceDate: '2026-12-17' }
    );

    assert.equal(summary.documentVerdicts[0].verdict, 'needs_review');
    assert.equal(summary.documentVerdicts[0].geminiStatus, 'failed');
    assert.ok(summary.alerts.some((a) => /Gemini AI fallback failed/i.test(a)));
  });

  it('prevents DL/RC name extractors from capturing adjacent field labels', () => {
    const rcRes = extractRc('Owner Name\nChassis Number: MAT611241APC22079\nEngine Number: 310A6600');
    assert.equal(rcRes.structuredData.ownerName, null);

    const dlRes = extractDl('Name\nDate of Birth: 10-01-1990');
    assert.equal(dlRes.structuredData.holderName, null);
  });

  it('reports explicit 429 and 400 error details from Gemini Vision fallback', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-key-only';
    try {
      const canvas = createCanvas(120, 60);
      const png = canvas.toBuffer('image/png');
      const mock429 = async () => ({ ok: false, status: 429, text: async () => '' });
      const mock400 = async () => ({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: 'Request contains an invalid argument.' } }),
      });

      await assert.rejects(
        () => extractDocumentWithVision(png, { fetchImpl: mock429 }),
        /quota\/rate limit exceeded \(HTTP 429\)/i
      );
      await assert.rejects(
        () => extractDocumentWithVision(png, { fetchImpl: mock400 }),
        /HTTP 400\): Request contains an invalid argument\./i
      );
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('POST /api/ocr/reparse re-extracts structured fields from edited rawText', async () => {
    const res = await fetch(`${baseUrl}/api/ocr/reparse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentType: 'rc',
        rawText: [
          'Indian Union Vehicle Registration Certificate',
          'Regn. Number: AN01Q6173',
          'Owner Name: SURENDRA UTTAM ARAKH',
          'Chassis Number: MAT611241APC22079',
          'Regn. Validity: 23-03-2036',
        ].join('\n'),
      }),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.structuredData.registrationNumber, 'AN01Q6173');
    assert.equal(body.data.structuredData.ownerName, 'SURENDRA UTTAM ARAKH');
    assert.equal(body.data.structuredData.chassisNumber, 'MAT611241APC22079');
    assert.equal(body.data.structuredData.expiryDate, '2036-03-23');
    assert.equal(body.data.structuredData.isExpired, false);
  });

  it('fastLocal skips redundant multi-pass local OCR when Vision fallback is active', async () => {
    const canvas = createCanvas(640, 220);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 640, 220);
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('Vehicle No: HR55BG9595', 40, 80);
    ctx.fillText('Owner Name: Surendra Arakh', 40, 140);
    const png = canvas.toBuffer('image/png');

    const res = await recognizeImage(png, {
      language: 'eng+hin',
      fastLocal: true,
    });
    assert.equal(res.passesAttempted, 1);
    assert.equal(res.engineUsed, 'onnx-paddle');
    assert.match(res.text, /HR55BG9595/i);
  });

  it('runTripVerificationTask processes batch concurrently, preserves order, and verifies', async () => {
    let active = 0;
    let peakActive = 0;
    const mockProcessor = async ({ originalName }) => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      await new Promise((r) => setTimeout(r, 30));
      active -= 1;
      return {
        documentId: `doc-${originalName}`,
        fileName: originalName,
        documentType: originalName.includes('rc') ? 'rc' : 'insurance',
        pageCount: 1,
        confidence: 95,
        needsReview: false,
        processingTime: 30,
        rawText: originalName,
        structuredData: originalName.includes('rc')
          ? { registrationNumber: 'HR55BG9595', ownerName: 'Surendra Arakh', expiryDate: '2035-01-01', isExpired: false }
          : { vehicleNumber: 'HR55BG9595', insuredName: 'Surendra Arakh', expiryDate: '2028-01-01', isExpired: false },
        fieldMeta: {},
        pages: [],
        warnings: [],
      };
    };

    const res = await runTripVerificationTask({
      files: [
        { path: '', originalname: 'rc.png', size: 100 },
        { path: '', originalname: 'ins.png', size: 100 },
        { path: '', originalname: 'ins2.png', size: 100 },
      ],
      concurrency: 3,
      processorFn: mockProcessor,
      referenceDate: '2026-12-18',
    });

    assert.ok(peakActive >= 2, `Expected concurrent execution, got peakActive=${peakActive}`);
    assert.equal(res.documents[0].fileName, 'rc.png');
    assert.equal(res.documents[1].fileName, 'ins.png');
    assert.equal(res.summary.checks.vehicleNumber.status, 'matched');
    assert.equal(res.overallStatus, 'valid');
  });

  it('retries primary Gemini model on 503 and picks earlier TR validity on DL', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevModel = process.env.GEMINI_VISION_MODEL;
    process.env.GEMINI_API_KEY = 'test-key-only';
    process.env.GEMINI_VISION_MODEL = 'gemini-3.5-flash-lite';
    const calledUrls = [];
    try {
      const canvas = createCanvas(120, 60);
      const png = canvas.toBuffer('image/png');
      const mockFetch = async (url) => {
        calledUrls.push(url);
        if (calledUrls.length === 1) {
          return { ok: false, status: 503, text: async () => '' };
        }
        return {
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        documentType: 'dl',
                        confidence: 96,
                        rawText: 'DL UP21 20160002470 MOSIM',
                        structuredData: {
                          dlNumber: 'UP21 20160002470',
                          holderName: 'MOSIM',
                          ntValidityDate: '2036-02-15',
                          trValidityDate: '2031-02-05',
                          expiryDate: '2036-02-15',
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      };

      const out = await extractDocumentWithVision(png, {
        fetchImpl: mockFetch,
        referenceDate: '2026-12-19',
      });
      assert.equal(calledUrls.length, 2);
      assert.ok(calledUrls.every((u) => u.includes('gemini-3.5-flash-lite')));
      assert.equal(out.modelUsed, 'gemini-3.5-flash-lite');
      assert.equal(out.structuredData.ntValidityDate, '2036-02-15');
      assert.equal(out.structuredData.trValidityDate, '2031-02-05');
      assert.equal(out.structuredData.expiryDate, '2031-02-05');
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GEMINI_VISION_MODEL;
      else process.env.GEMINI_VISION_MODEL = prevModel;
    }
  });
});
