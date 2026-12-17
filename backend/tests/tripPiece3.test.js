import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  namesMatch,
  normalizeVehicleNumber,
  verifyTripDocuments,
} from '../services/crossVerify.service.js';

describe('Trip Upgrade Piece 3: Cross-Document Verification Engine', () => {
  it('normalizes vehicle numbers and matches names with initials/middle names', () => {
    assert.equal(normalizeVehicleNumber('HR 38-X 4803'), 'HR38X4803');
    assert.equal(namesMatch('MR. SURENDRA UTTAM ARAKH', 'Surendra Arakh'), true);
    assert.equal(namesMatch('Ramesh Kumar', 'Suresh Yadav'), false);
  });

  it('passes a valid consistent 6-document trip (flagging transaction numbers for review)', () => {
    const docs = [
      {
        fileName: 'insurance.pdf',
        documentType: 'insurance',
        needsReview: false,
        structuredData: {
          insuredName: 'Surendra Uttam Arakh',
          vehicleNumber: 'HR 55 BG 9595',
          expiryDate: '2027-08-15',
          isExpired: false,
        },
        fieldMeta: { transactionVerifyFields: ['policyNumber'] },
      },
      {
        fileName: 'rc.jpg',
        documentType: 'rc',
        needsReview: false,
        structuredData: {
          ownerName: 'SURENDRA ARAKH',
          registrationNumber: 'HR55BG9595',
          expiryDate: '2035-02-20',
          isExpired: false,
        },
        fieldMeta: {},
      },
      {
        fileName: 'dl.jpg',
        documentType: 'dl',
        needsReview: false,
        structuredData: {
          holderName: 'Surendra Arakh',
          expiryDate: '2032-05-10',
          isExpired: false,
        },
        fieldMeta: {},
      },
      {
        fileName: 'slip.jpg',
        documentType: 'loading_slip',
        needsReview: true,
        structuredData: {
          vehicleNumber: 'HR55BG9595',
          driverName: 'Ramesh Kumar',
          freightAmount: 28000,
        },
        fieldMeta: { transactionVerifyFields: ['freightAmount'] },
      },
      {
        fileName: 'bilty.jpg',
        documentType: 'trip_bilty',
        needsReview: true,
        structuredData: {
          vehicleNumber: 'HR55BG9595',
          driverName: 'Ramesh Kumar',
          advanceAmount: 10000,
        },
        fieldMeta: { transactionVerifyFields: ['advanceAmount'] },
      },
      {
        fileName: 'pod.pdf',
        documentType: 'pod',
        needsReview: false,
        structuredData: {
          truckNumber: 'HR55BG9595',
        },
        fieldMeta: {},
      },
    ];

    const summary = verifyTripDocuments(docs, { referenceDate: '2026-12-17' });
    assert.equal(summary.checks.vehicleNumber.status, 'matched');
    assert.equal(summary.checks.vehicleNumber.matchedValue, 'HR55BG9595');
    assert.equal(summary.checks.ownerName.status, 'matched');
    assert.equal(summary.checks.dlRcName.status, 'matched');
    assert.equal(summary.counts.expired, 0);
    assert.equal(summary.counts.mismatch, 0);
    assert.equal(summary.missingRecommendedDocs.length, 0);
    // Overall needs_review because slip/bilty/insurance contain transaction numbers to verify
    assert.equal(summary.overallStatus, 'needs_review');
  });

  it('flags rejected when any document is expired or names/vehicles mismatch', () => {
    const docs = [
      {
        fileName: 'rc.jpg',
        documentType: 'rc',
        structuredData: {
          ownerName: 'Surendra Arakh',
          registrationNumber: 'AN01Q6173',
          expiryDate: '2026-03-23',
          isExpired: true,
        },
        fieldMeta: {},
      },
      {
        fileName: 'ins.jpg',
        documentType: 'insurance',
        structuredData: {
          insuredName: 'Different Owner Name',
          vehicleNumber: 'HR38X4803',
          expiryDate: '2028-01-01',
          isExpired: false,
        },
        fieldMeta: {},
      },
      {
        fileName: 'dl.jpg',
        documentType: 'dl',
        structuredData: { holderName: 'Ramesh Kumar', isExpired: false },
        fieldMeta: {},
      },
      {
        fileName: 'bilty.jpg',
        documentType: 'trip_bilty',
        structuredData: { driverName: 'Amit Sharma', vehicleNumber: 'HR38X4803' },
        fieldMeta: {},
      },
    ];

    const summary = verifyTripDocuments(docs, { referenceDate: '2026-12-17' });
    assert.equal(summary.overallStatus, 'rejected');
    assert.equal(summary.counts.expired, 1);
    assert.equal(summary.checks.vehicleNumber.status, 'mismatch');
    assert.equal(summary.checks.ownerName.status, 'mismatch');
    assert.equal(summary.checks.dlRcName.status, 'mismatch');
    assert.ok(summary.alerts.length >= 4);
  });
});
