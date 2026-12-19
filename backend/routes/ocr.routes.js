import { Router } from '../libs.js';
import {
  createTripBatch,
  extractDocument,
  getHealth,
  getTripStatus,
  reparseDocument,
  reverifyTrip,
  verifyTripSync,
} from '../controllers/doclens.controller.js';
import { createRateLimiter } from '../middleware/rateLimit.middleware.js';
import {
  uploadSingleDocument,
  uploadTripDocuments,
} from '../middleware/upload.middleware.js';

const router = Router();
const ocrRateLimiter = createRateLimiter();

router.get('/health', getHealth);
router.post('/ocr/extract', ocrRateLimiter, uploadSingleDocument, extractDocument);
router.post('/ocr/reparse', reparseDocument);

router.post('/trips/extract', ocrRateLimiter, uploadTripDocuments, createTripBatch);
router.post('/trips/verify-sync', ocrRateLimiter, uploadTripDocuments, verifyTripSync);
router.get('/trips/:jobId', getTripStatus);
router.post('/trips/reverify', reverifyTrip);

export default router;
