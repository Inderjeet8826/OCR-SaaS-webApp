# DocLens — Hybrid OCR & Trip Document Verification

DocLens is a full-stack Optical Character Recognition (OCR) and multi-document logistics trip verification app. Upload single documents or trip batches of up to **10 files** (`JPG`, `JPEG`, `PNG`, `WEBP`, `PDF`, max 10 MB / 10 PDF pages) to extract structured data, cross-verify trip compliance, edit **Structured Data** or **Editable Raw Text**, and approve final verified **JSON/TXT** output.

Supported document types:
- **Logistics Trip Packet:** `insurance`, `dl` (Driving Licence), `rc` (Registration Certificate), `loading_slip`, `trip_bilty`, `pod`
- **Standard Documents:** `aadhaar`, `pan`, `invoice`, `general`

---

## Current Processing Flow

All HTTP routes flow through a **single controller** (`backend/controllers/doclens.controller.js`), and all third-party backend libraries are centralized in **`backend/libs.js`**.

1. **Images (`JPG`, `JPEG`, `PNG`, `WEBP`) — Vision-First Fast Path:**
   - When `GEMINI_API_KEY` is configured and `VISION_FIRST_FOR_IMAGES !== 'false'`, images are compressed (`1280px` JPEG `q80`) and routed straight to **Gemini Vision** (`gemini-3.5-flash-lite`) in ~2–3s (handling rotation, glare, Hindi+English, and handwriting in one pass).
   - If Gemini fails or hits quota, DocLens flags **`Gemini Failed`** with the exact API error message and automatically falls back to full **Local OCR** (PaddleOCR ONNX + Tesseract.js).
2. **Digital Text PDFs:** Extracted free locally via `pdfjs-dist` (`₹0` API cost).
3. **Scanned PDFs:** Run 1 fast local ONNX pass and escalate weak pages to parallel Gemini Vision fallback (up to 3 pages).
4. **Cross-Verification (Trip Batches):** `verifyTripPacket` processes up to `3` files concurrently (keeping local ONNX/Tesseract serialized), cleans up temporary uploads automatically, and runs `crossVerify.service.js` for:
   - Expiry checks across all documents
   - Vehicle number match across documents
   - Owner name match (`RC ↔ Insurance`)
   - Driver name match (`DL ↔ RC`)
   - `Verify #` alerts on transaction numbers/amounts and `Manual Check` flags on missing/low-confidence fields
5. **Human Review & Sign-Off:** Operators can edit **Structured Data** or **Editable Raw Text**, click **Re-extract Fields from Text** (`POST /api/ocr/reparse`) and **Re-verify Edits** (`POST /api/trips/reverify`), then **Approve Final Trip Data** and export JSON/TXT.

---

## Key Backend Entrypoints

- **Single Controller:** `backend/controllers/doclens.controller.js` (`getHealth`, `extractDocument`, `reparseDocument`, `createTripBatch`, `verifyTripSync`, `getTripStatus`, `reverifyTrip`, and re-exported `verifyTripPacket`)
- **Central Library Registry:** `backend/libs.js` (single import barrel mirroring `backend/package.json` dependencies)
- **Direct Node.js Import (no Express boot):** `backend/index.js` (`verifyTripPacket`, `runTripVerificationTask`, `processUploadedDocument`, `reparseRawTextToStructured`, `verifyTripDocuments`, `terminateAllWorkers`)

```js
import { verifyTripPacket } from './backend/index.js';

const result = await verifyTripPacket({
  files, // [{ path, originalname, size }]
  language: 'eng+hin',
  hints: ['insurance', 'dl', 'rc', 'loading_slip'],
});
```

> Original uploaded files are deleted in a `finally` block after OCR. Parent applications that need to archive original files in S3/disk/DB should save copies before calling `verifyTripPacket` or `/api/trips/verify-sync`.

---

## Technology Stack

### Frontend
- **React 19** + **Vite**
- **JavaScript (ES6+)**
- **Tailwind CSS v4**
- **React Bits-inspired UI components** (`BlurText`, `AnimatedContent`, `SpotlightCard`, `ProcessingStepper`)
- **Lucide React** (icons)
- **Axios** (API communication)
- **PDF.js** (`pdfjs-dist` for client-side multi-page PDF preview)

### Backend
- **Node.js** + **Express.js** (REST API)
- **Multer** + **`file-type`** (temporary local upload & magic-byte validation)
- **Tesseract.js v6** + **`@gutenye/ocr-node` (PaddleOCR PP-OCRv4 ONNX)** + **`@huggingface/transformers` (`Xenova/trocr-base-handwritten`)** (local multi-engine OCR with auto-orientation & handwritten line fallback)
- **Sharp** (EXIF rotation, flattening, upscaling, grayscale, normalization, sharpening, median denoise, adaptive modes)
- **PDF.js** (`pdfjs-dist`) + **`@napi-rs/canvas`** (selectable text extraction & scanned PDF page rendering)
- **Zod** (request validation)
- **PostgreSQL** + **Sequelize** (optional persistence, disabled by default)

---

## Prerequisites

- **Node.js** v20+ (tested on Node v24.14.1)
- **npm** v10+
- *(Optional)* **PostgreSQL 14+** only if you enable `ENABLE_DATABASE=true`

---

## Installation

Install backend and frontend dependencies:

```bash
cd backend
npm install

cd ../frontend
npm install
```

---

## Environment Configuration

Copy the example environment files:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

### Backend (`backend/.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `5050` | Express server port |
| `CLIENT_URL` | `http://localhost:5173` | Allowed CORS frontend origin |
| `ENABLE_DATABASE` | `false` | Set to `true` to persist metadata and OCR results in PostgreSQL |
| `DB_HOST` | `localhost` | PostgreSQL host |
| `DB_PORT` | `5432` | PostgreSQL port |
| `DB_NAME` | `doclens` | PostgreSQL database name |
| `DB_USER` | `postgres` | PostgreSQL username |
| `DB_PASSWORD` | *(empty)* | PostgreSQL password |
| `OCR_LANGUAGES` | `eng+hin` | Default OCR language setting (`eng`, `hin`, or `eng+hin`) |
| `OCR_ENGINE` | `hybrid-local` | `hybrid-local` (ONNX PaddleOCR + Tesseract + TrOCR) or `tesseract-only` |
| `ENABLE_TROCR_HANDWRITING` | `false` | Optional local TrOCR-base-handwritten refinement (heavy RAM when `true`) |
| `ENABLE_VISION_FALLBACK` | `true` | Enables Gemini Vision when `GEMINI_API_KEY` is set |
| `VISION_FIRST_FOR_IMAGES` | `true` | Routes images directly to Gemini Vision (set `false` for local-first mode) |
| `GEMINI_API_KEY` | *(empty)* | Google AI Studio API key for fast Vision OCR / fallback |
| `GEMINI_VISION_MODEL` | `gemini-3.5-flash-lite` | Primary Gemini Vision model |
| `TRIP_BATCH_CONCURRENCY` | `3` | Parallel file workers inside `verifyTripPacket` (clamped `1..4`) |
| `OCR_CONFIDENCE_THRESHOLD` | `85` | Confidence threshold below which multi-pass retry / manual review triggers |
| `MAX_FILE_SIZE_MB` | `10` | Maximum upload size in MB |
| `MAX_PDF_PAGES` | `10` | Maximum PDF pages allowed per upload |
| `MAX_OCR_CONCURRENCY` | `1` | Maximum concurrent OCR jobs before returning HTTP `429` |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Sliding-window IP rate limit duration (ms) |
| `RATE_LIMIT_MAX_OCR` | `30` | Maximum OCR/batch upload requests per IP per window |

### Frontend (`frontend/.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:5050/api` | Backend REST API base URL |

---

## Optional PostgreSQL Setup

Persistence is **disabled by default** (`ENABLE_DATABASE=false`) so the MVP works immediately without a database and does not retain sensitive identity data.

To enable persistence:
1. Create the database in PostgreSQL:
   ```sql
   CREATE DATABASE doclens;
   ```
2. Set `ENABLE_DATABASE=true` and configure `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` in `backend/.env`.
3. On startup, Sequelize authenticates and syncs the `documents` and `ocr_results` tables (`Document.hasOne(OcrResult)` with a unique `documentId` foreign key and cascade deletion). Uploaded files and Base64 blobs are never stored in PostgreSQL.

---

## OCR Language Model Setup

Tesseract.js automatically downloads and caches trained language models (`eng.traineddata`, `hin.traineddata`) into `backend/.tessdata-cache/` on the first OCR run for each language selection. Subsequent runs load models from that local cache offline.

---

## Running the Application

Start both servers in separate terminals:

**Terminal 1 — Backend:**
```bash
cd backend
npm run dev
```
Backend runs on `http://localhost:5050`.

**Terminal 2 — Frontend:**
```bash
cd frontend
npm run dev
```
Frontend runs on `http://localhost:5173`.

For a production frontend build:
```bash
cd frontend
npm run build
```

---

## API Documentation

### `GET /api/health`
Returns backend status and active runtime configuration.

### `POST /api/trips/extract`
Accepts up to 10 `files` (`multipart/form-data`), optional `language`, and optional JSON `hints` array (`auto`, `insurance`, `dl`, `rc`, `loading_slip`, `trip_bilty`, `pod`). Returns `202 Accepted` with `{ jobId, status: "queued", totalFiles, items }`.

### `GET /api/trips/:jobId`
Polls async batch progress, per-document extraction results, and the final cross-verification `summary` (expiry checks, Vehicle No cross-check, Owner Name `RC <-> Insurance`, Driver Name `DL <-> RC`, Gemini status, and transaction manual-verify flags).

### `POST /api/trips/verify-sync`
Single blocking `async` HTTP endpoint (and `verifyTripPacket` exported from `backend/index.js` and `backend/controllers/doclens.controller.js` for direct Node.js integration): awaits OCR + cross-verification for all uploaded `files` (`1..10`), cleans temporary uploads, and returns `200 OK` with `{ overallStatus, summary, documents }` only once complete.

### `POST /api/trips/reverify`
Accepts edited `{ documents }` JSON and recomputes expiry status and cross-document verification summary.

### `POST /api/ocr/reparse`
Accepts `{ documentType, rawText, pages }` and re-extracts structured fields and expiry flags from operator-edited raw text.

### `POST /api/ocr/extract`
Accepts `multipart/form-data`:
- `file` *(required)*: `JPG`, `JPEG`, `PNG`, `WEBP`, or `PDF` (max 10 MB, max 10 PDF pages)
- `language` *(optional)*: `eng` | `hin` | `eng+hin`

Example response (`200 OK`):
```json
{
  "success": true,
  "data": {
    "documentId": "uuid",
    "fileName": "sample-pan.png",
    "documentType": "pan",
    "classificationConfidence": 95,
    "pageCount": 1,
    "confidence": 92.4,
    "needsReview": false,
    "processingTime": 1480,
    "rawText": "...",
    "structuredData": {
      "fullName": "ROHAN SAMPLE",
      "fatherName": "MOHAN SAMPLE",
      "dateOfBirth": "1995-04-10",
      "panNumber": "ABCDE1234F"
    },
    "fieldMeta": {
      "fieldConfidence": {},
      "lowConfidenceFields": [],
      "validationErrors": {}
    },
    "pages": [],
    "warnings": []
  }
}
```

Error codes:
- `400 MISSING_FILE` / `INVALID_REQUEST` / `CORRUPTED_IMAGE` / `CORRUPTED_PDF` / `PDF_PASSWORD_PROTECTED` / `PDF_PAGE_LIMIT_EXCEEDED`
- `413 FILE_TOO_LARGE`
- `415 UNSUPPORTED_FILE_TYPE`
- `429 OCR_CAPACITY_EXHAUSTED`

---

## Testing

Run the backend test suite (API validation, Sharp preprocessing, Tesseract.js multi-pass OCR, mixed/text PDF processing, classification, and extractors):

```bash
cd backend
npm test
```

Verify the frontend production bundle:

```bash
cd frontend
npm run build
```

---

## Known OCR Limitations & Security Notes

- **Accuracy:** OCR confidence is a heuristic signal, not a guarantee of factual accuracy. Severely skewed, heavily shadowed, handwritten, or dense multi-column table documents provide best-effort extraction and are flagged for manual review.
- **Synchronous & batch limits:** Single-doc OCR enforces `MAX_OCR_CONCURRENCY` (default `1`), sync batches allow up to `3` concurrent trips, and all upload endpoints apply IP rate limiting (`RATE_LIMIT_MAX_OCR` per `RATE_LIMIT_WINDOW_MS`), returning HTTP `429` when exceeded.
- **Vision-First API quota:** With `VISION_FIRST_FOR_IMAGES=true`, every uploaded image consumes 1 Gemini API call (digital PDFs stay local). When a call fails or hits quota (`HTTP 429`), DocLens surfaces `Gemini Failed` and falls back to local OCR.
- **In-memory batch jobs & approvals:** Polling job states (`POST /api/trips/extract`) live in memory (cleared on server restart), and final approvals are exported in client JSON/TXT rather than persisted in PostgreSQL.
- **Privacy & storage:** Uploaded files are written to a private non-public `backend/uploads/` directory with UUID filenames and deleted in a `finally` block after processing completes or fails. Sensitive Aadhaar numbers are masked (`XXXX XXXX 1234`) by default in the UI until explicitly revealed. Treat this MVP as a local demonstration tool rather than a production identity-verification service.

---

## Future Scalability Improvements

- **Handwriting & table models:** Swap or augment `ocr.service.js` with local ONNX-based handwriting recognition or layout-table models without changing API contracts or extractors.
- **Object storage adapter:** Replace `storage.service.js` local filesystem calls with an S3-compatible storage provider.
- **Asynchronous job processing:** Move long multi-page PDF OCR runs to a background worker queue with status polling or SSE progress streams when scaling beyond single-node MVP usage.
