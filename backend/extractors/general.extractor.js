import { normalizeWhitespace, splitCleanLines } from '../utils/textNormalizer.js';
import { buildFieldMeta, extractGenericKeyValues } from './extractorHelpers.js';

function isHeadingLine(line) {
  const trimmed = line.trim();
  if (trimmed.length < 3 || trimmed.length > 72) return false;
  if (/[.!?]$/.test(trimmed)) return false;

  if (/^#{1,4}\s+/.test(trimmed)) return true;
  if (/^\d+(?:\.\d+)*[.)]\s+[A-Z]/.test(trimmed)) return true;
  if (/^[A-Z0-9\s,&/-]{4,}$/.test(trimmed) && /[A-Z]{3}/.test(trimmed)) return true;
  if (/^[A-Za-z][A-Za-z0-9\s/-]{2,40}:$/.test(trimmed)) return true;

  return false;
}

/**
 * Extracts general document structure: headings, paragraphs, key-value pairs, word/line stats, and sections.
 */
export function extractGeneral(rawText = '', lines = [], pages = []) {
  const normalizedText = normalizeWhitespace(rawText);
  const cleanLines =
    lines.length > 0
      ? lines.map((l) => l.text.trim()).filter(Boolean)
      : splitCleanLines(normalizedText);

  const headings = [];
  const sections = [];
  let currentSection = { heading: null, content: [] };

  for (const line of cleanLines) {
    if (isHeadingLine(line)) {
      if (currentSection.heading || currentSection.content.length > 0) {
        sections.push({
          heading: currentSection.heading,
          content: currentSection.content.join('\n'),
        });
      }
      const cleanHeading = line.replace(/^#{1,4}\s+/, '').replace(/:$/, '').trim();
      headings.push(cleanHeading);
      currentSection = { heading: cleanHeading, content: [] };
    } else {
      currentSection.content.push(line);
    }
  }

  if (currentSection.heading || currentSection.content.length > 0) {
    sections.push({
      heading: currentSection.heading,
      content: currentSection.content.join('\n'),
    });
  }

  const keyValues = extractGenericKeyValues(cleanLines);

  const paragraphs = normalizedText
    ? normalizedText
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
    : [];

  const words = normalizedText ? normalizedText.split(/\s+/).filter(Boolean) : [];

  const structuredData = {
    documentSummary: headings[0] || paragraphs[0]?.slice(0, 120) || null,
    headings,
    keyValues,
    paragraphCount: paragraphs.length,
    lineCount: cleanLines.length,
    wordCount: words.length,
    pageCount: pages.length || 1,
    sections,
  };

  return {
    structuredData,
    fieldMeta: buildFieldMeta({}, lines, {}),
  };
}
