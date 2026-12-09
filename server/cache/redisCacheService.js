const redis = require('redis');

// Redis client setup (redis v4+ natively returns Promises)
const client = redis.createClient({
    socket: {
        host: process.env.REDIS_HOST || '127.0.0.1',
        port: Number(process.env.REDIS_PORT) || 6379
    }
});

// Handle connection errors
client.on('error', (err) => {
    console.error('Redis client connection error:', err);
});

let connectPromise = null;

// Connect to Redis (deduplicating concurrent connect attempts)
async function connectRedis() {
    if (client.isOpen) return;
    if (!connectPromise) {
        connectPromise = client.connect()
            .then(() => {
                console.log('Redis client connected');
            })
            .catch((err) => {
                console.error('Redis client connection error:', err);
                throw err;
            })
            .finally(() => {
                connectPromise = null;
            });
    }
    await connectPromise;
}

// RedisCacheService class definition
class RedisCacheService {

    // Ensure Redis connection
  async ensureConnected() {
    if (!client.isOpen) {
        await connectRedis();
    }
  }
  
  // Helper function to create Redis namespace key using model name
  createNamespaceKey(model) {
    const modelName = this.getModelName(model);
    return `namespace:${modelName}`;
  }

  // Function to get the model name dynamically
  getModelName(model) {
    return model?.modelName || model?.name || model;
  }

  // Mock function to simulate collection handler (to be replaced with real DB call)
  async fetchFromCollectionHandler(model, fields) {
    const modelName = this.getModelName(model);
    console.log(`Fetching ${modelName} data from collection with fields:`, fields);
    return [];
  }

  // Function to cache data dynamically in Redis based on model and key
  async cacheInNamespace(model, key, value) {
    await this.ensureConnected();

    const namespaceKey = this.createNamespaceKey(model);

    if (key) {
      await client.hSet(namespaceKey, String(key), JSON.stringify(value));
      console.log(`Cached ${key} in namespace ${this.getModelName(model)}`);
    } else if (Array.isArray(value)) {
      if (value.length > 0) {
        await client.lPush(namespaceKey, value.map(item => JSON.stringify(item)));
      }
      console.log(`Cached list in namespace ${this.getModelName(model)}`);
    } else {
      throw new Error('To cache a list, provide an array of values without a key.');
    }
  }

  // Function to get data by key, or fetch from collection handler if not in cache
  async getDataFromCacheOrCollection(model, keyValue = '', keyField = '', fields = []) {
    await this.ensureConnected();

    const namespaceKey = this.createNamespaceKey(model);

    const cachedData = await client.hGet(namespaceKey, String(keyValue));
    if (cachedData) {
      console.log(`Data for key ${keyValue} found in cache`);
      return JSON.parse(cachedData);
    }

    console.log(`Data for key ${keyValue} not found in cache, fetching from collection...`);
    const dataFromCollection = await this.fetchFromCollectionHandler(model, fields);

    if (keyField) {
        if (dataFromCollection?.length > 0) {
            for (const data of dataFromCollection) {
                const resolvedKey = data[keyField] ?? null;
                await this.cacheInNamespace(model, resolvedKey, data);
            }
        }
    } else {
        await this.cacheInNamespace(model, null, dataFromCollection);
    }

    return dataFromCollection;
  }

  // Function to get list data or fetch from collection if not cached
  async getListDataFromCacheOrCollection(model, fields) {
    await this.ensureConnected();

    const namespaceKey = this.createNamespaceKey(model);

    const exists = await client.exists(namespaceKey);
    if (exists) {
      const listData = await client.lRange(namespaceKey, 0, -1);
      return listData.map(item => JSON.parse(item));
    }

    console.log(`List data for ${this.getModelName(model)} not found in cache, fetching from collection...`);
    const listDataFromCollection = await this.fetchFromCollectionHandler(model, fields);

    await this.cacheInNamespace(model, null, listDataFromCollection);

    return listDataFromCollection;
  }

  // Function to clear all Redis data
  async clearAllCache() {
    await this.ensureConnected();

    await client.flushAll();
    console.log('All Redis cache cleared.');
  }

  // Function to clear cache for a specific model
  async clearCacheForModel(model) {
    await this.ensureConnected();

    const namespaceKey = this.createNamespaceKey(model);
    await client.del(namespaceKey);
    console.log(`Cache for ${this.getModelName(model)} cleared.`);
  }

  async disconnect() {
    if (client.isOpen) {
      await client.quit();
    }
  }
}

// Export the RedisCacheService instance
module.exports = new RedisCacheService();