import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import ocrRoutes from './routes/ocr.routes.js';

export function createApp() {
  const app = express();
  const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';

  app.use(helmet());
  app.use(
    cors({
      origin: clientUrl,
      methods: ['GET', 'POST'],
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    req.setTimeout(120_000);
    res.setTimeout(120_000);
    next();
  });

  app.use('/api', ocrRoutes);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
