import { getSequelize, isDatabaseEnabled } from '../config/database.js';
import { defineDocumentModel } from './Document.js';
import { defineOcrResultModel } from './OcrResult.js';

let initializedModels = null;

/**
 * Initializes Sequelize models and associations if ENABLE_DATABASE=true.
 * Returns { Document, OcrResult, sequelize } or null when database persistence is disabled.
 */
export function getModels() {
  if (!isDatabaseEnabled()) {
    return null;
  }

  if (initializedModels) {
    return initializedModels;
  }

  const sequelize = getSequelize();
  const Document = defineDocumentModel(sequelize);
  const OcrResult = defineOcrResultModel(sequelize);

  Document.hasOne(OcrResult, {
    foreignKey: 'documentId',
    as: 'ocrResult',
    onDelete: 'CASCADE',
    onUpdate: 'CASCADE',
  });

  OcrResult.belongsTo(Document, {
    foreignKey: 'documentId',
    as: 'document',
    onDelete: 'CASCADE',
    onUpdate: 'CASCADE',
  });

  initializedModels = { sequelize, Document, OcrResult };
  return initializedModels;
}

/**
 * Authenticates and syncs database schema when ENABLE_DATABASE=true.
 */
export async function initDatabase() {
  if (!isDatabaseEnabled()) {
    return false;
  }

  const models = getModels();
  await models.sequelize.authenticate();
  await models.sequelize.sync();
  console.log('[database] PostgreSQL connected and Sequelize models synced.');
  return true;
}

export async function closeDatabase() {
  if (initializedModels?.sequelize) {
    await initializedModels.sequelize.close();
    initializedModels = null;
  }
}
