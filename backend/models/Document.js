import { DataTypes } from '../libs.js';

export function defineDocumentModel(sequelize) {
  return sequelize.define(
    'Document',
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
      },
      fileName: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      fileType: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      fileSize: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      documentType: {
        type: DataTypes.ENUM(
          'aadhaar',
          'pan',
          'invoice',
          'pod',
          'insurance',
          'dl',
          'rc',
          'loading_slip',
          'trip_bilty',
          'general'
        ),
        allowNull: false,
        defaultValue: 'general',
      },
      status: {
        type: DataTypes.ENUM('processing', 'completed', 'failed'),
        allowNull: false,
        defaultValue: 'processing',
      },
      pageCount: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1,
      },
    },
    {
      tableName: 'documents',
      timestamps: true,
    }
  );
}
