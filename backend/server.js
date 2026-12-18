import 'dotenv/config';
import { createApp } from './app.js';
import { closeDatabase, initDatabase } from './models/index.js';
import { terminateAllWorkers } from './services/ocr.service.js';
import { warmUpOnnxOcr } from './services/onnxOcr.service.js';
import { cleanupStaleTempFiles } from './services/storage.service.js';

const app = createApp();
const port = Number(process.env.PORT || 5050);

await initDatabase();
cleanupStaleTempFiles();

const server = app.listen(port, () => {
  console.log(`DocLens backend listening on http://localhost:${port}`);
  if (process.env.OCR_ENGINE !== 'tesseract-only') {
    warmUpOnnxOcr().catch(() => {});
  }
});

async function shutdown(signal) {
  console.log(`[server] Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    await terminateAllWorkers();
    await closeDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export { app, server };
