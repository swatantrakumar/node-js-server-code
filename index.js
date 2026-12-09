const fs = require('node:fs');
const path = require('node:path');

// Load .env using Node's native loader without throwing if .env is absent in production
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const { connectToDatabase, disconnectDatabase } = require('./server/db/dbConnection');
const loadApi = require('./server/api/api');
const LoadCache = require('./server/cache/loadCache');
const redisCacheService = require('./server/cache/redisCacheService');
const HtmlToPdf = require('./server/handler/htmlHandler/htmlToPdf');
const logger = require('./server/utils/logger');

let isShuttingDown = false;

async function gracefulShutdown(signal, exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info(`Received ${signal}. Starting graceful shutdown...`);

  const forceTimer = setTimeout(() => {
    logger.error('Forced exit after shutdown timeout');
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  try {
    LoadCache.stopNotifier();
    await loadApi.stopServer();
    await HtmlToPdf.closeSharedBrowser();
    await disconnectDatabase();
    await redisCacheService.disconnect();
    logger.info('Graceful shutdown completed.');
  } catch (err) {
    logger.error('Error during graceful shutdown', { error: err?.message || err });
    exitCode = 1;
  } finally {
    process.exit(exitCode);
  }
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM', 0));
process.on('SIGINT', () => void gracefulShutdown('SIGINT', 0));

// Global handlers to prevent ECONNRESET drops from crashing dev and ensure safe exit on fatal errors
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection', { reason: reason?.stack || reason });
});

process.on('uncaughtException', (err) => {
  if (err && err.code === 'ECONNRESET') {
    logger.warn('Intercepted ECONNRESET: Socket closed unexpectedly by MongoDB peer.');
    return;
  }
  logger.error('Uncaught Exception — shutting down safely', { error: err?.stack || err });
  void gracefulShutdown('uncaughtException', 1);
});

// Connect to the MongoDB server
connectToDatabase();
