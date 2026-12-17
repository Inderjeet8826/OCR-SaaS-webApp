import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { extractDl } from '../extractors/dl.extractor.js';
import { extractInsurance } from '../extractors/insurance.extractor.js';
import { extractLogisticsSlipOrBilty } from '../extractors/logistics.extractor.js';
import { extractRc } from '../extractors/rc.extractor.js';
import { extractDocumentWithVision } from '../services/visionFallback.service.js';
import { classifyDocument } from '../utils/documentClassifier.js';

describe('Trip Upgrade Piece 2: 6 Document Types & Manual/Transaction Verification', () => {
  it('extracts insurance name, GST, vehicle number, and expiry', () => {
    const text = [
      'Bajaj Allianz General Insurance Company Ltd',
      'Policy No: OG-25-1102-1801-00001234',
      'Insured Name: Surendra Uttam Arakh',
      'Vehicle No: AN01Q6173',
      'GSTIN: 30ABFCS1472H1ZM',
      'Date of Expiry: 23/03/2026',
    ].join('\n');

    assert.equal(classifyDocument(text).documentType, 'insurance');
    const out = extractInsurance(text, [], { referenceDate: '2026-12-17' });
    assert.equal(out.structuredData.insuredName, 'Surendra Uttam Arakh');
    assert.equal(out.structuredData.gstNumber, '30ABFCS1472H1ZM');
    assert.equal(out.structuredData.vehicleNumber, 'AN01Q6173');
    assert.equal(out.structuredData.expiryDate, '2026-03-23');
    assert.equal(out.structuredData.isExpired, true);
    assert.ok(out.fieldMeta.transactionVerifyFields.includes('policyNumber'));
  });

  it('extracts DL fields and flags missing fields for manual check', () => {
    const text = [
      'INDIAN UNION DRIVING LICENCE',
      'DL No: MH12 20150012345',
      'Name: Ramesh Kumar',
      'DOB: 12/04/1988',
      'Validity (NT): 11/04/2035',
      'COV: LMV, TRANS',
    ].join('\n');

    assert.equal(classifyDocument(text).documentType, 'dl');
    const out = extractDl(text, [], { referenceDate: '2026-12-17' });
    assert.equal(out.structuredData.dlNumber, 'MH1220150012345');
    assert.equal(out.structuredData.holderName, 'Ramesh Kumar');
    assert.equal(out.structuredData.expiryDate, '2035-04-11');
    assert.equal(out.structuredData.isExpired, false);
    // Father name, issue date, and address are absent -> flagged for manual check & edit
    assert.ok(out.fieldMeta.manualCheckFields.includes('fatherOrHusbandName'));
    assert.ok(out.fieldMeta.manualCheckFields.includes('address'));
  });

  it('extracts RC details and flags missing fields for manual check', () => {
    const text = [
      'Indian Union Vehicle Registration Certificate',
      'Regn.Number Date of Regn. Regn.Validity',
      'AN01Q6173 24-03-2011 23-03-2026',
      'Chassis Number: MAT611241APC22079',
      'Engine Number: 310A6600-7052502',
      'Owner Name: SURENDRA UTTAM ARAKH',
      'Fuel: PETROL',
    ].join('\n');

    assert.equal(classifyDocument(text).documentType, 'rc');
    const out = extractRc(text, [], { referenceDate: '2026-12-17' });
    assert.equal(out.structuredData.registrationNumber, 'AN01Q6173');
    assert.equal(out.structuredData.ownerName, 'SURENDRA UTTAM ARAKH');
    assert.equal(out.structuredData.chassisNumber, 'MAT611241APC22079');
    assert.equal(out.structuredData.expiryDate, '2026-03-23');
    assert.equal(out.structuredData.isExpired, true);
    assert.ok(out.fieldMeta.manualCheckFields.includes('address'));
  });

  it('extracts Loading Slip & Trip Bilty pen-written keyValues and flags transaction numbers', () => {
    const slipText = [
      'LOADING SLIP',
      'Slip No: LS-409',
      'Date: 16/12/2026',
      'Vehicle No: HR55BG9595',
      'Driver Name: Ramesh Kumar',
      'Material: Air Coolers',
      'Weight: 5120',
      'Freight: 28500',
      'Advance: 10000',
      'Balance: 18500',
      'Diesel Cash: 4500',
    ].join('\n');

    assert.equal(classifyDocument(slipText).documentType, 'loading_slip');
    const slipOut = extractLogisticsSlipOrBilty(slipText, [], 'loading_slip');
    assert.equal(slipOut.structuredData.slipNumber, 'LS-409');
    assert.equal(slipOut.structuredData.vehicleNumber, 'HR55BG9595');
    assert.equal(slipOut.structuredData.driverName, 'Ramesh Kumar');
    assert.equal(slipOut.structuredData.freightAmount, 28500);
    assert.equal(slipOut.structuredData.advanceAmount, 10000);
    assert.equal(slipOut.structuredData.balanceAmount, 18500);
    assert.ok(slipOut.fieldMeta.transactionVerifyFields.includes('freightAmount'));
    assert.ok(slipOut.fieldMeta.transactionVerifyFields.includes('advanceAmount'));
    assert.ok(slipOut.fieldMeta.transactionVerifyFields.includes('balanceAmount'));
    const dieselIdx = slipOut.structuredData.keyValues.findIndex((kv) => kv.key === 'Diesel Cash');
    assert.ok(dieselIdx >= 0);
    assert.ok(slipOut.fieldMeta.transactionVerifyKeyValues.includes(dieselIdx));

    const biltyText = [
      'TRIP BILTY / GOODS RECEIPT',
      'Bilty No: TB-9921',
      'Date: 16/12/2026',
      'Truck No: HR38X4803',
      'Driver: Suresh Yadav',
      'From: Gurgaon',
      'To: Patna',
      'Freight: 42000',
    ].join('\n');

    assert.equal(classifyDocument(biltyText).documentType, 'trip_bilty');
    const biltyOut = extractLogisticsSlipOrBilty(biltyText, [], 'trip_bilty');
    assert.equal(biltyOut.structuredData.biltyNumber, 'TB-9921');
    assert.equal(biltyOut.structuredData.vehicleNumber, 'HR38X4803');
    assert.equal(biltyOut.structuredData.driverName, 'Suresh Yadav');
    assert.equal(biltyOut.structuredData.freightAmount, 42000);
  });

  it('normalizes Vision fallback output for trip_bilty including transaction verify flags', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-key';
    try {
      const canvas = createCanvas(200, 80);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 200, 80);
      const tinyPng = canvas.toBuffer('image/png');
      const mockFetch = async () => ({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      documentType: 'trip_bilty',
                      confidence: 94,
                      rawText: 'TRIP BILTY\nBilty No: TB-101\nFreight: 35000',
                      structuredData: {
                        biltyNumber: 'TB-101',
                        date: '16/12/2026',
                        vehicleNumber: 'HR55BG9595',
                        driverName: 'Ramesh Kumar',
                        freightAmount: 35000,
                        advanceAmount: 12000,
                        balanceAmount: 23000,
                        keyValues: [{ key: 'UTR Ref', value: 'UTR99887766' }],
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

      const out = await extractDocumentWithVision(tinyPng, { fetchImpl: mockFetch });
      assert.equal(out.documentType, 'trip_bilty');
      assert.equal(out.structuredData.biltyNumber, 'TB-101');
      assert.ok(out.fieldMeta.transactionVerifyFields.includes('freightAmount'));
      assert.deepEqual(out.fieldMeta.transactionVerifyKeyValues, [0]);
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });
});
