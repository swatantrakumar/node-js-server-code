const loadApi = require('../api/api');
const Config = require('../enum/config'); // Import the config file
const CollectionHandler = require('../handler/collectionHandler');
const logger = require('../utils/logger');
const mongoose = require('mongoose');

let isApiLoaded = false;

// Connection Event Handlers to prevent crashes on network drops
mongoose.connection.on('connected', () => {
  logger.info('MongoDB connected successfully');
});

mongoose.connection.on('error', (err) => {
  logger.error('MongoDB connection error', { error: err?.message || err });
});

mongoose.connection.on('disconnected', () => {
  logger.warn('MongoDB disconnected. Reconnecting...');
});

const connectToDatabase = async () => {
  try {    
    await mongoose.connect(Config.MONGODB_URI, {
      dbName: Config.DATABASE_NAME,
      serverSelectionTimeoutMS: 30000,
      socketTimeoutMS: 45000,
      maxPoolSize: 50,
      minPoolSize: 2,
    });
    if (!isApiLoaded) {
      await loadApi();
      isApiLoaded = true;
    }
  } catch (err) {
    logger.error('Failed to connect to MongoDB', { error: err?.message || err });
  }
};

const disconnectDatabase = async () => {
  await CollectionHandler.closeAllDynamicConnections();
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
};

module.exports = { connectToDatabase, disconnectDatabase };