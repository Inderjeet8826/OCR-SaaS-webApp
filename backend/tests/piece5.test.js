import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { extractAadhaar } from '../extractors/aadhaar.extractor.js';
import { extractExpiryInfo } from '../extractors/extractorHelpers.js';
import { extractGeneral } from '../extractors/general.extractor.js';
import { extractInsurance } from '../extractors/insurance.extractor.js';
import { extractPod } from '../extractors/pod.extractor.js';
import { preprocessImage } from '../services/image.service.js';
import { refineLowConfidenceLinesWithTrocr } from '../services/onnxOcr.service.js';
import { recognizeImage, terminateAllWorkers } from '../services/ocr.service.js';
import {
  extractDocumentWithVision,
  shouldTriggerVisionFallback,
} from '../services/visionFallback.service.js';
import { classifyDocument } from '../utils/documentClassifier.js';

function renderPinkPodRotated90() {
  const canvas = createCanvas(1050, 560);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f6b8c9'; // pink paper
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#182449'; // dark blue ink
  ctx.font = 'bold 30px sans-serif';
  const lines = [
    'SSRC LOGISTICS PVT. LTD.',
    'DESTINATION COPY',
    'CONSIGNMENT NOTE NO: 7070233769',
    'GSTIN No: 30ABFCS1472H1ZM',
    'Consignor: Voltas Ltd',
    'Consignee: Delhivery Ltd',
    'From: Bhiwadi',
    'To: Patana',
    'TRUCK NO: HR38X4803',
    'E-Way Bill No: 731689925950',
  ];
  lines.forEach((line, idx) => {
    ctx.fillText(line, 40, 52 + idx * 48);
  });

  // Rotate 90 degrees clockwise to mimic a sideways scanned POD
  return sharp(canvas.toBuffer('image/png')).rotate(90).png().toBuffer();
}

function renderHandwrittenLinePng(text) {
  const canvas = createCanvas(460, 90);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 460, 90);
  ctx.fillStyle = '#14245a';
  ctx.font = 'italic 34px Georgia, serif';
  ctx.fillText(text, 24, 58);
  return canvas.toBuffer('image/png');
}

after(async () => {
  await terminateAllWorkers();
});

describe('Piece 5: Path 1 ONNX OCR, Auto-Orientation, TrOCR & POD/General Extractors', () => {
  it('supports blue-ink preprocessing mode for colored paper forms', async () => {
    const rotatedPinkPod = await renderPinkPodRotated90();
    const enhanced = await preprocessImage(rotatedPinkPod, 'blue-ink');
    assert.equal(enhanced.mode, 'blue-ink');
    assert.ok(Buffer.isBuffer(enhanced.buffer));
  });

  it('auto-rotates sideways pink POD, classifies as pod, and extracts structured fields', async () => {
    const rotatedPinkPod = await renderPinkPodRotated90();
    const ocrResult = await recognizeImage(rotatedPinkPod, {
      language: 'eng',
      confidenceThreshold: 80,
    });

    assert.equal(ocrResult.angleApplied, 270);
    assert.match(ocrResult.text, /SSRC LOGISTICS/i);
    assert.match(ocrResult.text, /7070233769/);

    const classification = classifyDocument(ocrResult.text, ocrResult.lines);
    assert.equal(classification.documentType, 'pod');

    const { structuredData } = extractPod(ocrResult.text, ocrResult.lines);
    assert.match(structuredData.transporterName || '', /SSRC LOGISTICS/i);
    assert.equal(structuredData.consignmentNumber, '7070233769');
    assert.equal(structuredData.gstNumber, '30ABFCS1472H1ZM');
    assert.equal(structuredData.truckNumber, 'HR38X4803');
    assert.equal(structuredData.ewayBillNumber, '731689925950');
  });

  it('recovers Aadhaar address anchored to PIN code even when Address label is garbled', () => {
    const garbledAadhaarText = [
      'Unique Identification Authority of India',
      'Addres:',
      'D/O: Uma Shankar Prasad, Nimej,',
      'Buxar, Bihar - 802130',
      '3851 7793 7572',
    ].join('\n');

    const { structuredData } = extractAadhaar(garbledAadhaarText);
    assert.equal(structuredData.pinCode, '802130');
    assert.match(structuredData.address || '', /Uma Shankar Prasad/i);
    assert.match(structuredData.address || '', /802130/);
  });

  it('extracts generic Key: Value pairs from general documents', () => {
    const noteText = [
      'DELIVERY LOG',
      'Driver Name: Ramesh Kumar',
      'Vehicle Number: DL01AB1234',
      'Total Boxes: 45',
    ].join('\n');

    const { structuredData } = extractGeneral(noteText);
    assert.equal(structuredData.keyValues.length, 3);
    assert.deepEqual(structuredData.keyValues[0], {
      key: 'Driver Name',
      value: 'Ramesh Kumar',
    });
  });

  it('runs local TrOCR-base-handwritten on low-confidence line crops', async () => {
    const linePng = renderHandwrittenLinePng('Voltas Ltd Bhiwadi');
    const fakeLowConfLines = [
      {
        text: 'V0ltas',
        confidence: 52,
        bbox: { x0: 10, y0: 10, x1: 440, y1: 80 },
        words: [],
      },
    ];

    const { lines, refinedCount } = await refineLowConfidenceLinesWithTrocr(
      linePng,
      fakeLowConfLines
    );
    assert.equal(refinedCount, 1);
    assert.match(lines[0].text, /Voltas/i);
    assert.equal(lines[0].source, 'trocr-handwritten');
  });

  it('classifies insurance policies and flags expired vs active expiry dates', () => {
    const expiredPolicy = [
      'HDFC ERGO GENERAL INSURANCE',
      'CERTIFICATE OF INSURANCE',
      'Policy No: POL-2025-8812',
      'Insured Name: Rahul Verma',
      'Period of Insurance: 01/01/2025 to 31/12/2025',
      'Date of Expiry: 31/12/2025',
    ].join('\n');

    assert.equal(classifyDocument(expiredPolicy).documentType, 'insurance');
    const expiredOut = extractInsurance(expiredPolicy, [], { referenceDate: '2026-12-16' });
    assert.equal(expiredOut.structuredData.policyNumber, 'POL-2025-8812');
    assert.equal(expiredOut.structuredData.expiryDate, '2025-12-31');
    assert.equal(expiredOut.structuredData.isExpired, true);
    assert.equal(expiredOut.structuredData.expiryStatus, 'Expired');
    assert.match(expiredOut.fieldMeta.validationErrors.expiryDate || '', /expired/i);

    const activePolicy = [
      'ICICI LOMBARD INSURANCE POLICY',
      'Policy No: POL-2026-9910',
      'Valid Upto: 31/12/2027',
    ].join('\n');
    const activeOut = extractInsurance(activePolicy, [], { referenceDate: '2026-12-16' });
    assert.equal(activeOut.structuredData.expiryDate, '2027-12-31');
    assert.equal(activeOut.structuredData.isExpired, false);
    assert.equal(activeOut.structuredData.expiryStatus, 'Active');
    assert.equal(activeOut.fieldMeta.validationErrors.expiryDate, undefined);

    const bajajSample = [
      'Bajaj Allianz General Insurance Company Ltd',
      'Policy Nu mber OG-11-9906-1801-00003441 Product Private Car-Package Policy',
      'Period Of Insurance From:10-Jan-2011,00:00 Policy issued Online On 10-Dec-201005:31:14',
      'To:09-Jan-2012Midnight Cover Note No',
      'Insured Name MrPushkarAdsule Zone A',
    ].join('\n');
    const bajajOut = extractInsurance(bajajSample, [], { referenceDate: '2026-12-16' });
    assert.equal(bajajOut.structuredData.policyNumber, 'OG-11-9906-1801-00003441');
    assert.equal(bajajOut.structuredData.insuredName, 'MrPushkarAdsule');
    assert.equal(bajajOut.structuredData.startDate, '2011-01-10');
    assert.equal(bajajOut.structuredData.expiryDate, '2012-01-09');
    assert.equal(bajajOut.structuredData.isExpired, true);
    assert.equal(bajajOut.structuredData.expiryStatus, 'Expired');
  });

  it('extracts expiry status across DL, RC, and ignores DOB or Issue Date', () => {
    const expiredDl = [
      'INDIAN UNION DRIVING LICENCE',
      'DL No: MH12 20100012345',
      'Date of Birth: 15/06/1990',
      'Issue Date: 10/05/2010',
      'Validity (NT): 09/05/2024',
    ].join('\n');
    const dlOut = extractExpiryInfo(expiredDl, { referenceDate: '2026-12-16' });
    assert.equal(dlOut.expiryDate, '2024-05-09');
    assert.equal(dlOut.isExpired, true);
    assert.equal(dlOut.expiryStatus, 'Expired');

    const activeRc = [
      'CERTIFICATE OF REGISTRATION',
      'Reg. No: HR38X4803',
      'Reg. Date: 01/03/2020',
      'Reg. Validity: 28/02/2035',
    ].join('\n');
    const rcOut = extractExpiryInfo(activeRc, { referenceDate: '2026-12-16' });
    assert.equal(rcOut.expiryDate, '2035-02-28');
    assert.equal(rcOut.isExpired, false);
    assert.equal(rcOut.expiryStatus, 'Active');

    const panWithoutExpiry = 'INCOME TAX DEPARTMENT\nDate of Birth: 10/04/1995\nABCDE1234F';
    const panOut = extractExpiryInfo(panWithoutExpiry, { referenceDate: '2026-12-16' });
    assert.equal(panOut.expiryDate, null);
    assert.equal(panOut.isExpired, null);

    // Multi-column RC card where Regn.Validity header sits on the line above its date
    const twoRowRc = [
      'Indian Union Vehicle Registration Certificate',
      'Regn.Number Date of Regn. Regn.Validity',
      'AN01Q6173 24-03-2011 23-03-2026',
    ].join('\n');
    const twoRowOut = extractExpiryInfo(twoRowRc, { referenceDate: '2026-12-16' });
    assert.equal(twoRowOut.expiryDate, '2026-03-23');
    assert.equal(twoRowOut.isExpired, true);
    assert.equal(twoRowOut.expiryStatus, 'Expired');
  });

  it('triggers Gemini Vision fallback selectively and validates returned JSON safely', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevEnabled = process.env.ENABLE_VISION_FALLBACK;
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    process.env.ENABLE_VISION_FALLBACK = 'true';

    try {
      // Digital PDFs stay local (0 cost)
      assert.equal(
        shouldTriggerVisionFallback({
          rawText: 'Digital PDF invoice text with enough characters',
          confidence: null,
          needsReview: false,
          documentType: 'general',
          structuredData: {},
          pages: [{ source: 'pdf-text' }],
        }),
        false
      );

      // Scanned handwritten POD missing fields triggers fallback
      assert.equal(
        shouldTriggerVisionFallback({
          rawText: 'SSRC LOGISTICS',
          confidence: 65,
          needsReview: true,
          documentType: 'pod',
          structuredData: { gstNumber: '30ABFCS1472H1ZM' },
          pages: [{ source: 'ocr' }],
        }),
        true
      );

      const samplePng = renderHandwrittenLinePng('SSRC POD TEST');
      const mockFetch = async () => ({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      documentType: 'pod',
                      confidence: 95,
                      rawText: 'SSRC LOGISTICS PVT. LTD.\nCONSIGNMENT NO: 7070233769',
                      structuredData: {
                        transporterName: 'SSRC LOGISTICS PVT. LTD.',
                        consignmentNumber: '7070233769',
                        date: '16/11/2026',
                        consignorName: 'Voltas Ltd.',
                        consigneeName: 'Delhivery Ltd.',
                        origin: 'Bhiwadi',
                        destination: 'Patana',
                        truckNumber: 'HR 38 X 4803',
                        ewayBillNumber: '731689925950',
                        invoiceNumber: '6608105456',
                        packages: 112,
                        weight: 3264,
                        gstNumber: '30ABFCS1472H1ZM',
                        remarks: null,
                      },
                      warnings: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });

      const visionOut = await extractDocumentWithVision(samplePng, {
        language: 'eng+hin',
        fetchImpl: mockFetch,
        referenceDate: '2026-12-16',
      });

      assert.equal(visionOut.documentType, 'pod');
      assert.equal(visionOut.structuredData.consignmentNumber, '7070233769');
      assert.equal(visionOut.structuredData.date, '2026-11-16');
      assert.equal(visionOut.structuredData.truckNumber, 'HR38X4803');
      assert.equal(visionOut.structuredData.ewayBillNumber, '731689925950');
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevEnabled === undefined) delete process.env.ENABLE_VISION_FALLBACK;
      else process.env.ENABLE_VISION_FALLBACK = prevEnabled;
    }
  });
});
