import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { inspectImage, preprocessImage } from '../services/image.service.js';
import { recognizeImage, terminateAllWorkers } from '../services/ocr.service.js';

function renderTestPng(lines, { bg = '#ffffff', fg = '#111111', alphaBg = false } = {}) {
  const canvas = createCanvas(900, 360);
  const ctx = canvas.getContext('2d');
  if (!alphaBg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.fillStyle = fg;
  ctx.font = 'bold 34px sans-serif';
  lines.forEach((line, idx) => {
    ctx.fillText(line, 48, 80 + idx * 58);
  });
  return canvas.toBuffer('image/png');
}

after(async () => {
  await terminateAllWorkers();
});

describe('Piece 2: Image preprocessing & Multi-pass OCR', () => {
  it('preprocesses images across minimal, standard, and high-contrast modes', async () => {
    const png = renderTestPng(['DOCLENS OCR TEST', 'INVOICE 1042'], { alphaBg: true });
    const meta = await inspectImage(png);
    assert.equal(meta.width, 900);
    assert.equal(meta.height, 360);

    for (const mode of ['minimal', 'standard', 'high-contrast']) {
      const processed = await preprocessImage(png, mode);
      assert.ok(Buffer.isBuffer(processed.buffer));
      assert.equal(processed.mode, mode);
      assert.ok(processed.width >= 1500, `Expected upscaled width for ${mode}`);
    }
  });

  it('rejects corrupted image buffers with CORRUPTED_IMAGE', async () => {
    await assert.rejects(
      () => preprocessImage(Buffer.from('not-a-valid-image'), 'standard'),
      (err) => err.code === 'CORRUPTED_IMAGE' && err.statusCode === 400
    );
  });

  it('recognizes text and structured lines/words from a generated PNG', async () => {
    const png = renderTestPng([
      'INVOICE NO: INV-2026-009',
      'DATE: 15/12/2026',
      'TOTAL AMOUNT: 4500.00',
    ]);

    const result = await recognizeImage(png, { language: 'eng', confidenceThreshold: 80 });
    assert.match(result.text, /INVOICE/i);
    assert.match(result.text, /4500/);
    assert.ok(result.confidence > 0);
    assert.ok(Array.isArray(result.lines) && result.lines.length >= 2);
    assert.ok(Array.isArray(result.words) && result.words.length >= 4);
    assert.ok(result.words[0].bbox && typeof result.words[0].bbox.x0 === 'number');
  });

  it('triggers multi-pass OCR when validation fails or confidence is low', async () => {
    const lowContrastPng = renderTestPng(
      ['LOW CONTRAST TEXT', 'AMOUNT 990'],
      { bg: '#e5e5e5', fg: '#b5b5b5' }
    );

    const result = await recognizeImage(lowContrastPng, {
      language: 'eng',
      confidenceThreshold: 99, // force multi-pass evaluation
    });

    assert.ok(result.passesAttempted >= 2);
    assert.equal(result.needsReview, true);
    assert.ok(result.warnings.length >= 1);
  });
});
