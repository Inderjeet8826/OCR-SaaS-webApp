import { DataTypes } from '../libs.js';

export function defineOcrResultModel(sequelize) {
  return sequelize.define(
    'OcrResult',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
      },
      documentId: {
        type: DataTypes.UUID,
        allowNull: false,
        unique: true,
      },
      rawText: {
        type: DataTypes.TEXT,
        allowNull: false,
      },
      structuredData: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: {},
      },
      pageResults: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: [],
      },
      confidence: {
        type: DataTypes.FLOAT,
        allowNull: true,
      },
      processingTime: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      needsReview: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
    },
    {
      tableName: 'ocr_results',
      timestamps: true,
    }
  );
}
