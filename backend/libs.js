// Central registry of all third-party libraries used by the DocLens backend.
// Keep in sync with backend/package.json (heavy OCR/ML models remain lazy-initialized in services).
export { default as express, Router } from 'express';
export { default as cors } from 'cors';
export { default as helmet } from 'helmet';
export { default as multer } from 'multer';
export { z } from 'zod';
export { v4 as uuidv4 } from 'uuid';
export { fileTypeFromFile } from 'file-type';
export { default as sharp } from 'sharp';
export { createCanvas } from '@napi-rs/canvas';
export * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
export { createWorker, OEM, PSM } from 'tesseract.js';
export { default as Ocr } from '@gutenye/ocr-node';
export { env as hfEnv, pipeline, RawImage } from '@huggingface/transformers';
export { Sequelize, DataTypes } from 'sequelize';
