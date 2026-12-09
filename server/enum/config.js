const parseBool = (value, fallback) => {
    if (value === undefined || value === '') return fallback;
    return String(value).trim().toLowerCase() === 'true';
};

const parseNumber = (value, fallback) => {
    if (value === undefined || value === '') return fallback;
    const parsed = Number.parseInt(value, 10);
    return Number.isNaN(parsed) ? fallback : parsed;
};

const deepFreeze = (obj) => {
    if (!obj || typeof obj !== 'object') return obj;
    for (const value of Object.values(obj)) {
        deepFreeze(value);
    }
    return Object.freeze(obj);
};

function resolveMongoUri({ dbMode, dbHost, dbPort, clusterHost, user, pass }) {
    switch (dbMode) {
        case 'local':
            return process.env.LOCAL_MONGODB_URI || process.env.MONGODB_URI || `mongodb://${dbHost}:${dbPort}`;
        case 'custom':
        case 'uri':
            if (!process.env.MONGODB_URI && process.env.NODE_ENV === 'production') {
                throw new Error('MONGODB_URI is required when DB_MODE is set to custom/uri.');
            }
            return process.env.MONGODB_URI || '';
        case 'cluster':
        case 'atlas':
        case 'server':
        default: {
            if (process.env.CLUSTER_MONGODB_URI) {
                return process.env.CLUSTER_MONGODB_URI;
            }
            if (process.env.NODE_ENV === 'production' && (!user || !pass)) {
                throw new Error('DB_USER and DB_PASSWORD are required when DB_MODE is set to cluster.');
            }
            return `mongodb+srv://${user}:${pass}@${clusterHost}`;
        }
    }
}

const DB_MODE = (process.env.DB_MODE || 'cluster').trim().toLowerCase();
const DB_HOST = process.env.DB_HOST || '127.0.0.1';
const DB_PORT = parseNumber(process.env.DB_PORT, 27017);
const DB_CLUSTER_HOST = process.env.DB_CLUSTER_HOST || 'cluster0.mkite.mongodb.net';
const DB_USER = process.env.DB_USER || '';
const DB_PASSWORD = process.env.DB_PASSWORD || '';

const encodedUser = encodeURIComponent(DB_USER);
const encodedPass = encodeURIComponent(DB_PASSWORD);

const Config = deepFreeze({
    // Database connection settings (DB_MODE: 'local' | 'cluster' | 'custom')
    DB_MODE,
    DB_HOST,
    DB_PORT,
    DB_CLUSTER_HOST,
    DATABASE_NAME: process.env.DATABASE_NAME || 'central-elabs-prod',
    MONGODB_URI: resolveMongoUri({
        dbMode: DB_MODE,
        dbHost: DB_HOST,
        dbPort: DB_PORT,
        clusterHost: DB_CLUSTER_HOST,
        user: encodedUser,
        pass: encodedPass
    }),
    COLLECTION_NAME: process.env.COLLECTION_NAME || 'yourCollectionName',

    // Server configuration
    PORT: parseNumber(process.env.PORT, 8080),

    // Database credentials
    DB_USER,
    DB_PASSWORD,

    // Common statuses and roles
    STATUS_ACTIVE: 'active',
    STATUS_INACTIVE: 'inactive',
    ROLE_ADMIN: 'admin',
    ROLE_USER: 'user',

    // Application paths and defaults
    PACKAGE_PATH: 'server/model/',
    DEFAULT_REFCODE: process.env.DEFAULT_REFCODE || 'MCLR01',
    STORAGE_ROOT_PATH: process.env.STORAGE_ROOT_PATH || 'server',
    FILE_SYSTEM: process.env.FILE_SYSTEM || 'local',

    // AWS S3 configuration
    AWS: {
        BUCKET_PREFIX: process.env.AWS_BUCKET_PREFIX || 'prod/appId/refCode/COLLECTION/series/serialId'
    },
    AWS_CONFIG: {
        region: process.env.AWS_REGION || 'ap-south-1'
    },

    // Authentication settings
    AUTH: {
        MODE: process.env.AUTH_MODE || 'email',
        SEND_MAIL: parseBool(process.env.AUTH_SEND_MAIL, true),
        USER: {
            ENABLED: parseBool(process.env.AUTH_USER_ENABLED, false)
        }
    },

    // Notifier & email batching
    NOTIFIER_DB: process.env.NOTIFIER_DB || 'central_notifier',
    EMAIL: {
        BATCH: {
            SIZE: parseNumber(process.env.EMAIL_BATCH_SIZE, 20)
        }
    }
});

module.exports = Config;