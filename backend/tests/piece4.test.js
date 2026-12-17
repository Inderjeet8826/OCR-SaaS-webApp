import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createCanvas } from '@napi-rs/canvas';
import { Sequelize } from 'sequelize';
import { createApp } from '../app.js';
import { extractAadhaar } from '../extractors/aadhaar.extractor.js';
import { extractGeneral } from '../extractors/general.extractor.js';
import { extractInvoice } from '../extractors/invoice.extractor.js';
import { extractPan } from '../extractors/pan.extractor.js';
import { defineDocumentModel } from '../models/Document.js';
import { getModels } from '../models/index.js';
import { defineOcrResultModel } from '../models/OcrResult.js';
import { terminateAllWorkers } from '../services/ocr.service.js';
import { UPLOADS_DIR } from '../services/storage.service.js';
import { classifyDocument } from '../utils/documentClassifier.js';
import { normalizeDate, normalizeDevanagariDigits } from '../utils/textNormalizer.js';
import {
  isValidAadhaar,
  isValidGstin,
  isValidPan,
  isValidPinCode,
  maskAadhaar,
} from '../utils/validators.js';

let server;
let baseUrl;

function renderDocImage(lines, width = 1000, height = 520) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#111111';
  ctx.font = 'bold 30px sans-serif';
  lines.forEach((line, idx) => {
    ctx.fillText(line, 44, 66 + idx * 52);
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

describe('Piece 4: Validators, Classifiers, Extractors & End-to-End API', () => {
  it('validates PAN, Aadhaar (Verhoeff), PIN, GSTIN, dates, and Devanagari digits', () => {
    assert.equal(normalizeDevanagariDigits('१९९८-०१-०५'), '1998-01-05');
    assert.equal(normalizeDate('15/12/2026'), '2026-12-15');
    assert.equal(normalizeDate('15 Dec 2026'), '2026-12-15');
    assert.equal(normalizeDate('31/02/2026'), null);

    assert.equal(isValidPan('ABCDE1234F'), true);
    assert.equal(isValidPan('12345ABCDE'), false);

    assert.equal(isValidAadhaar('9999 0000 1231'), true);
    assert.equal(isValidAadhaar('9999 0000 1230'), false);
    assert.equal(maskAadhaar('999900001231'), 'XXXX XXXX 1231');

    assert.equal(isValidPinCode('560001'), true);
    assert.equal(isValidPinCode('060001'), false);
    assert.equal(isValidGstin('29ABCDE1234F1Z5'), true);
  });

  it('classifies Aadhaar, PAN, Invoice, and General documents accurately', () => {
    assert.equal(
      classifyDocument('Government of India\nSample Person\nDOB: 01/01/1995\nMale\n9999 0000 1231').documentType,
      'aadhaar'
    );
    assert.equal(
      classifyDocument('INCOME TAX DEPARTMENT\nGOVT OF INDIA\nPermanent Account Number\nABCDE1234F').documentType,
      'pan'
    );
    assert.equal(
      classifyDocument('TAX INVOICE\nInvoice No: INV-42\nGSTIN: 29ABCDE1234F1Z5\nGrand Total: 1180.00').documentType,
      'invoice'
    );
    assert.equal(
      classifyDocument('Meeting Notes\nDiscussed quarterly engineering milestones and roadmap.').documentType,
      'general'
    );
  });

  it('extracts structured fields without fabricating missing values', () => {
    const aadhaarText = [
      'Government of India',
      'Aarav Test',
      'DOB: 14/05/1994',
      'Male',
      'Address: 42 MG Road, Bengaluru, Karnataka - 560001',
      '9999 0000 1231',
    ].join('\n');
    const aadhaar = extractAadhaar(aadhaarText);
    assert.equal(aadhaar.structuredData.fullName, 'Aarav Test');
    assert.equal(aadhaar.structuredData.dateOfBirth, '1994-05-14');
    assert.equal(aadhaar.structuredData.gender, 'Male');
    assert.equal(aadhaar.structuredData.aadhaarNumber, '9999 0000 1231');
    assert.equal(aadhaar.structuredData.aadhaarMasked, 'XXXX XXXX 1231');
    assert.equal(aadhaar.structuredData.pinCode, '560001');

    const panText = [
      'INCOME TAX DEPARTMENT',
      'GOVT. OF INDIA',
      'Name: PRIYA TEST',
      "Father's Name: RAJESH TEST",
      'Date of Birth: 20/08/1992',
      'ABCDE1234F',
    ].join('\n');
    const pan = extractPan(panText);
    assert.equal(pan.structuredData.fullName, 'PRIYA TEST');
    assert.equal(pan.structuredData.fatherName, 'RAJESH TEST');
    assert.equal(pan.structuredData.dateOfBirth, '1992-08-20');
    assert.equal(pan.structuredData.panNumber, 'ABCDE1234F');

    const invText = [
      'ACME SOFTWARE PVT LTD',
      'TAX INVOICE',
      'Invoice No: INV-2026-101',
      'Invoice Date: 15-12-2026',
      'GSTIN: 29ABCDE1234F1Z5',
      'Bill To: Beta Corp',
      'Subtotal: 10000.00',
      'Total Tax: 1800.00',
      'Grand Total: 11800.00',
    ].join('\n');
    const inv = extractInvoice(invText);
    assert.equal(inv.structuredData.invoiceNumber, 'INV-2026-101');
    assert.equal(inv.structuredData.invoiceDate, '2026-12-15');
    assert.equal(inv.structuredData.sellerName, 'ACME SOFTWARE PVT LTD');
    assert.equal(inv.structuredData.customerName, 'Beta Corp');
    assert.equal(inv.structuredData.gstNumber, '29ABCDE1234F1Z5');
    assert.equal(inv.structuredData.subtotal, 10000);
    assert.equal(inv.structuredData.taxAmount, 1800);
    assert.equal(inv.structuredData.totalAmount, 11800);

    const gen = extractGeneral('PROJECT OVERVIEW\nDocLens extracts structured fields locally.');
    assert.deepEqual(gen.structuredData.headings, ['PROJECT OVERVIEW']);
    assert.equal(gen.structuredData.sections.length, 1);
  });

  it('configures optional Sequelize models safely and stays disabled by default', () => {
    assert.equal(getModels(), null);
    const sequelize = new Sequelize('postgres://user:pass@localhost:5432/doclens', {
      dialect: 'postgres',
      logging: false,
    });
    const Document = defineDocumentModel(sequelize);
    const OcrResult = defineOcrResultModel(sequelize);
    Document.hasOne(OcrResult, { foreignKey: 'documentId', onDelete: 'CASCADE' });
    OcrResult.belongsTo(Document, { foreignKey: 'documentId' });
    assert.ok(Document.rawAttributes.documentType);
    assert.ok(OcrResult.rawAttributes.documentId.unique);
  });

  it('POST /api/ocr/extract processes PAN image end-to-end and cleans temp upload', async () => {
    const png = renderDocImage([
      'INCOME TAX DEPARTMENT',
      'GOVT. OF INDIA',
      'Name: ROHAN SAMPLE',
      "Father's Name: MOHAN SAMPLE",
      'Date of Birth: 10/04/1995',
      'ABCDE1234F',
    ]);

    const beforeFiles = new Set(
      (await fs.readdir(UPLOADS_DIR)).filter(
        (f) => f !== '.gitkeep' && !f.startsWith('._')
      )
    );

    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), 'sample-pan.png');
    form.append('language', 'eng');

    const res = await fetch(`${baseUrl}/api/ocr/extract`, {
      method: 'POST',
      body: form,
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.documentType, 'pan');
    assert.equal(body.data.structuredData.panNumber, 'ABCDE1234F');
    assert.equal(body.data.structuredData.dateOfBirth, '1995-04-10');
    assert.ok(typeof body.data.processingTime === 'number');
    assert.ok(Array.isArray(body.data.pages) && body.data.pages.length === 1);

    const newFiles = (await fs.readdir(UPLOADS_DIR)).filter(
      (f) => f !== '.gitkeep' && !f.startsWith('._') && !beforeFiles.has(f)
    );
    assert.equal(newFiles.length, 0, 'Temporary uploaded file must be deleted after processing');
  });

  it('POST /api/ocr/extract processes Invoice image end-to-end', async () => {
    const png = renderDocImage([
      'TAX INVOICE',
      'Invoice No: INV-882',
      'Invoice Date: 15/12/2026',
      'GSTIN: 29ABCDE1234F1Z5',
      'Bill To: Horizon Labs',
      'Subtotal: 5000.00',
      'Tax Amount: 900.00',
      'Grand Total: 5900.00',
    ]);

    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), 'invoice.png');
    form.append('language', 'eng');

    const res = await fetch(`${baseUrl}/api/ocr/extract`, {
      method: 'POST',
      body: form,
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.documentType, 'invoice');
    assert.equal(body.data.structuredData.invoiceNumber, 'INV-882');
    assert.equal(body.data.structuredData.gstNumber, '29ABCDE1234F1Z5');
    assert.equal(body.data.structuredData.totalAmount, 5900);
  });
});
