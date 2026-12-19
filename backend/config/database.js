import { Sequelize } from '../libs.js';

export function isDatabaseEnabled() {
  return process.env.ENABLE_DATABASE === 'true';
}

let sequelizeInstance = null;

/**
 * Returns a singleton Sequelize instance when ENABLE_DATABASE=true, or null when disabled.
 */
export function getSequelize() {
  if (!isDatabaseEnabled()) {
    return null;
  }

  if (!sequelizeInstance) {
    sequelizeInstance = new Sequelize(
      process.env.DB_NAME || 'doclens',
      process.env.DB_USER || 'postgres',
      process.env.DB_PASSWORD || '',
      {
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT || 5432),
        dialect: 'postgres',
        logging: false,
      }
    );
  }

  return sequelizeInstance;
}
