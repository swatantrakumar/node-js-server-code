const crypto = require('node:crypto');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const dataRoutes = require('../routes/dataRoutes');
const publicDataRoutes = require('../routes/publicDataRoutes');
const authRoutes = require('../routes/authRoutes');
const userRoutes = require('../routes/userRoutes');
const saveRoutes = require('./../routes/saveRoutes');
const downloadRoutes = require('./../routes/downloadRoutes');
const versionRoutes = require('./../routes/versionRoutes');
const restRoutes = require('./../routes/restServiceRoutes');
const authMiddleware = require('../middleware/authMiddleware');
const authenticateJWT = require('../middleware/authenticateJWT');
const Config = require('../enum/config');
const LoadCache = require('../cache/loadCache');
const PermissionHandler = require('../handler/permissionHandler');
const templateHandler = require('../handler/templateHandler');
const logger = require('../utils/logger');

const permissionHandler = new PermissionHandler();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

let httpServer = null;
let isAppReady = false;

// Validate critical production environment settings early
function validateEnvironment() {
    if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
        throw new Error('JWT_SECRET environment variable is required in production.');
    }
    if (!Config.MONGODB_URI) {
        throw new Error('MONGODB_URI configuration is missing.');
    }
}

// Configure CORS: strict whitelist via CORS_ORIGINS if defined, safe fallback otherwise
const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
    : null;

if (process.env.NODE_ENV === 'production' && !allowedOrigins) {
    logger.warn('CORS_ORIGINS is not configured; falling back to reflected origin. Set CORS_ORIGINS in production.');
}

app.use(helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(compression());

app.use(cors({
    origin(origin, callback) {
        if (!origin || !allowedOrigins || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(new Error('Not allowed by CORS'));
    },
    credentials: true
}));

// Request correlation ID & structured latency logging
app.use((req, res, next) => {
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);
    const start = process.hrtime.bigint();
    res.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
        logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} ${durationMs.toFixed(1)}ms`, { requestId });
    });
    next();
});

// Safe cookie parser middleware (guards malformed % encodings against URIError crashes)
app.use((req, res, next) => {
    const cookieHeader = req.headers?.cookie;
    req.cookies = {};
    if (cookieHeader) {
        for (const cookie of cookieHeader.split(';')) {
            const eqIdx = cookie.indexOf('=');
            if (eqIdx <= 0) continue;
            const name = cookie.slice(0, eqIdx).trim();
            const rawVal = cookie.slice(eqIdx + 1).trim();
            if (!name) continue;
            try {
                req.cookies[name] = decodeURIComponent(rawVal);
            } catch {
                req.cookies[name] = rawVal;
            }
        }
    }
    next();
});

// Rate limiters to protect against brute-force & DoS while keeping normal usage unaffected
const generalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/health_check' || req.path === '/ready'
});

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 50,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many authentication requests, please try again later.' }
});

const publicLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'Too many requests, please try again later.' }
});

app.use(generalLimiter);

// Option 1: Safe 1mb global JSON limit; 50mb limit scoped specifically to file-saving /rest/ins
const defaultJsonParser = express.json({ limit: '1mb' });
const saveJsonParser = express.json({ limit: '50mb' });

app.use((req, res, next) => {
    if (req.path.startsWith('/rest/ins') || req.path.startsWith('/rest/rpts')) {
        return saveJsonParser(req, res, next);
    }
    return defaultJsonParser(req, res, next);
});

async function loadApi (){
    validateEnvironment();

    await Promise.all([
        LoadCache.refreshCache(),
        templateHandler.prepareTemplates()
    ]);
    await permissionHandler.fetAppRoleAndAppRoleBindingAndAppUsersGroupAndProcessData();
    isAppReady = true;

    app.get('/health_check', (req, res) => {
        res.json({ status: 'ok', message: 'API is working!' });
    });

    app.get('/ready', (req, res) => {
        const dbReady = mongoose.connection.readyState === 1;
        if (dbReady && isAppReady) {
            return res.status(200).json({ status: 'ready', db: 'connected' });
        }
        return res.status(503).json({ status: 'not_ready', dbReady, cacheReady: isAppReady });
    });

    // Routes (same endpoints and auth semantics preserved)
    app.use('/rest', publicLimiter, restRoutes);
    app.use('/rest/login', authLimiter, authMiddleware, authRoutes);
    app.use('/rest/rpts', authenticateJWT, dataRoutes);
    app.use('/rest/public/rpts', publicLimiter, publicDataRoutes);
    app.use('/rest/user', authenticateJWT, userRoutes);
    app.use('/rest/ins', authenticateJWT, saveRoutes);
    app.use('/rest/downloads', authenticateJWT, downloadRoutes);
    app.use('/rest/git', authenticateJWT, versionRoutes);

    // 404 fallback
    app.use((req, res) => {
        res.status(404).json({ message: 'Route not found', requestId: req.id });
    });

    // Centralized Global Error Middleware (Express 5 forwards async rejections here automatically)
    app.use((err, req, res, next) => {
        if (res.headersSent) {
            return next(err);
        }
        logger.error(err.message || 'Unhandled request error', {
            requestId: req.id,
            status: err.status || err.statusCode,
            stack: err.stack
        });

        if (err.type === 'entity.too.large') {
            return res.status(413).json({ message: 'Request payload too large', requestId: req.id });
        }
        if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
            return res.status(400).json({ message: 'Invalid JSON payload', requestId: req.id });
        }
        if (err.message === 'Not allowed by CORS') {
            return res.status(403).json({ message: 'CORS origin not allowed', requestId: req.id });
        }

        const statusCode = err.status || err.statusCode || 500;
        const isProd = process.env.NODE_ENV === 'production';
        return res.status(statusCode).json({
            message: isProd && statusCode >= 500 ? 'Internal server error' : (err.message || 'Internal server error'),
            requestId: req.id
        });
    });

    httpServer = app.listen(Config.PORT, () => {
        logger.info(`Server is running on http://localhost:${Config.PORT}`);
    });

    // Schedule the task to run every 5 minutes
    // cron.schedule('*/5 * * * *', () => {
    //     console.log('Checking for pending emails...');
    //     // sendEmailHandler.sendPendingEmails();
    // });
}

async function stopServer() {
    isAppReady = false;
    if (!httpServer) return;
    await new Promise((resolve) => {
        httpServer.close((err) => {
            if (err) logger.error('Error closing HTTP server', { error: err.message });
            httpServer = null;
            resolve();
        });
    });
}

loadApi.app = app;
loadApi.stopServer = stopServer;

module.exports = loadApi;
