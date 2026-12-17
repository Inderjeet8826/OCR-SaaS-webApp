import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { terminateAllWorkers } from '../services/ocr.service.js';
import { processPdf } from '../services/pdf.service.js';

/**
 * Minimal pure-JS PDF 1.4 generator for testing text, image-only (scanned), mixed, and multi-page PDFs.
 */
function buildPdfFromPages(pagesSpec) {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  const pageIds = [];

  for (const spec of pagesSpec) {
    if (spec.type === 'text') {
      const escapedLines = spec.lines.map((line, idx) => {
        const safe = line.replace(/[()\\]/g, '\\$&');
        const y = 740 - idx * 24;
        return `BT /F1 14 Tf 50 ${y} Td (${safe}) Tj ET`;
      });
      const stream = escapedLines.join('\n');
      const contentId = addObj(
        `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`
      );
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    } else if (spec.type === 'scanned') {
      const jpegBuf = spec.jpegBuffer;
      const imgId = addObj(
        Buffer.concat([
          Buffer.from(
            `<< /Type /XObject /Subtype /Image /Width ${spec.width} /Height ${spec.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBuf.length} >>\nstream\n`,
            'latin1'
          ),
          jpegBuf,
          Buffer.from('\nendstream', 'latin1'),
        ])
      );
      const drawCmd = `q 512 0 0 220 50 500 cm /Im0 Do Q`;
      const contentId = addObj(
        `<< /Length ${Buffer.byteLength(drawCmd, 'latin1')} >>\nstream\n${drawCmd}\nendstream`
      );
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
  const offsets = [0];
  let bytePos = chunks[0].length;

  objects.forEach((obj, idx) => {
    offsets.push(bytePos);
    const header = Buffer.from(`${idx + 1} 0 obj\n`, 'latin1');
    const body = Buffer.isBuffer(obj) ? obj : Buffer.from(obj, 'latin1');
    const footer = Buffer.from('\nendobj\n', 'latin1');
    chunks.push(header, body, footer);
    bytePos += header.length + body.length + footer.length;
  });

  const xrefStart = bytePos;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'latin1'));

  return Buffer.concat(chunks);
}

function createScannedPageJpeg(lines) {
  const canvas = createCanvas(900, 380);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111111';
  ctx.font = 'bold 34px sans-serif';
  lines.forEach((line, idx) => {
    ctx.fillText(line, 40, 80 + idx * 60);
  });
  return {
    jpegBuffer: canvas.toBuffer('image/jpeg', 92),
    width: canvas.width,
    height: canvas.height,
  };
}

after(async () => {
  await terminateAllWorkers();
});

describe('Piece 3: PDF processing (text, scanned, mixed, limits)', () => {
  it('extracts text directly from multi-page text-based PDFs', async () => {
    const pdfBuffer = buildPdfFromPages([
      { type: 'text', lines: ['INVOICE #9001', 'Seller: Acme Tech Pvt Ltd'] },
      { type: 'text', lines: ['Page Two Summary', 'Total Payable: INR 12500.00'] },
    ]);

    const result = await processPdf(pdfBuffer, { language: 'eng' });
    assert.equal(result.pageCount, 2);
    assert.equal(result.confidence, null);
    assert.equal(result.pages[0].source, 'pdf-text');
    assert.equal(result.pages[1].source, 'pdf-text');
    assert.match(result.rawText, /INVOICE #9001/);
    assert.match(result.rawText, /Total Payable: INR 12500\.00/);
  });

  it('handles mixed PDFs by rendering scanned pages and running OCR', async () => {
    const scannedSpec = createScannedPageJpeg([
      'SCANNED RECEIPT PAGE',
      'AMOUNT DUE: 840.00',
    ]);
    const pdfBuffer = buildPdfFromPages([
      { type: 'text', lines: ['Digital Cover Page', 'DocLens Mixed PDF Document'] },
      { type: 'scanned', ...scannedSpec },
    ]);

    const result = await processPdf(pdfBuffer, { language: 'eng', confidenceThreshold: 70 });
    assert.equal(result.pageCount, 2);
    assert.equal(result.pages[0].source, 'pdf-text');
    assert.equal(result.pages[1].source, 'ocr');
    assert.ok(typeof result.confidence === 'number' && result.confidence > 0);
    assert.match(result.pages[1].text, /SCANNED/i);
    assert.match(result.pages[1].text, /840/);
  });

  it('rejects PDFs exceeding MAX_PDF_PAGES with PDF_PAGE_LIMIT_EXCEEDED', async () => {
    const elevenPages = Array.from({ length: 11 }, (_, i) => ({
      type: 'text',
      lines: [`Page ${i + 1} content line for testing limits`],
    }));
    const pdfBuffer = buildPdfFromPages(elevenPages);

    await assert.rejects(
      () => processPdf(pdfBuffer, { language: 'eng' }),
      (err) => err.code === 'PDF_PAGE_LIMIT_EXCEEDED' && err.statusCode === 400
    );
  });

  it('rejects corrupted PDF buffers with CORRUPTED_PDF', async () => {
    await assert.rejects(
      () => processPdf(Buffer.from('%PDF-1.4\ncorrupted-bytes'), { language: 'eng' }),
      (err) => err.code === 'CORRUPTED_PDF' && err.statusCode === 400
    );
  });
});
