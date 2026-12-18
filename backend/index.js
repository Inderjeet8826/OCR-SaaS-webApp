// Clean Node.js programmatic entrypoint (does not boot the Express server)
export {
  processUploadedDocument,
  reparseRawTextToStructured,
  runTripVerificationTask,
  verifyTripPacket,
} from './services/documentPipeline.service.js';
export { verifyTripDocuments } from './services/crossVerify.service.js';
export { terminateAllWorkers } from './services/ocr.service.js';
