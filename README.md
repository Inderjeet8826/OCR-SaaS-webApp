# DocLens — Local OCR & Document Intelligence MVP

DocLens is a local, full-stack Optical Character Recognition (OCR) and document intelligence web application. Users can upload images (`JPG`, `JPEG`, `PNG`, `WEBP`) and `PDF` documents (up to 10 MB and 10 pages), preview them in the browser, extract readable text locally in English and Hindi, classify supported document types (`aadhaar`, `pan`, `invoice`, `general`), inspect and edit structured fields, and export results as `TXT` or `JSON`.

All document processing runs locally on Node.js using open-source libraries—without external OCR APIs, Python services, authentication, or permanent document storage.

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
| `ENABLE_VISION_FALLBACK` | `true` | Enables Gemini Vision fallback when `GEMINI_API_KEY` is set |
| `GEMINI_API_KEY` | *(empty)* | Optional Google AI Studio API key for handwritten/low-confidence fallback |
| `GEMINI_VISION_MODEL` | `gemini-2.5-flash` | Primary Vision fallback model |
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
Single blocking `async` HTTP endpoint (and `verifyTripPacket` exported from `backend/index.js` for direct Node.js integration): awaits OCR + cross-verification for all uploaded `files` (`1..10`), cleans temporary uploads, and returns `200 OK` with `{ overallStatus, summary, documents }` only once complete.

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
- **Synchronous concurrency:** OCR runs synchronously per HTTP request with `MAX_OCR_CONCURRENCY` (default `1`) to protect CPU and memory on a single Node.js instance; extra concurrent requests receive HTTP `429`.
- **Privacy & storage:** Uploaded files are written to a private non-public `backend/uploads/` directory with UUID filenames and deleted in a `finally` block after processing completes or fails. Sensitive Aadhaar numbers are masked (`XXXX XXXX 1234`) by default in the UI until explicitly revealed. Treat this MVP as a local demonstration tool rather than a production identity-verification service.

---

## Future Scalability Improvements

- **Handwriting & table models:** Swap or augment `ocr.service.js` with local ONNX-based handwriting recognition or layout-table models without changing API contracts or extractors.
- **Object storage adapter:** Replace `storage.service.js` local filesystem calls with an S3-compatible storage provider.
- **Asynchronous job processing:** Move long multi-page PDF OCR runs to a background worker queue with status polling or SSE progress streams when scaling beyond single-node MVP usage.
