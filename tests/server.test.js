const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const loadApi = require('../server/api/api');
const AuthController = require('../server/controllers/authController');
const VersionRestController = require('../server/controllers/versionRestController');
const authMiddleware = require('../server/middleware/authMiddleware');
const authenticateJWT = require('../server/middleware/authenticateJWT');
const QueryHandler = require('../server/handler/queryHandler/queryHandler');
const RetrievalQueryHandler = require('../server/handler/queryHandler/retrievalQueryHandler');
const LocalStorageFileHandler = require('../server/handler/localStorageFileHandler');
const QueueManagerHandler = require('../server/notifierServer/handler/queueManagerHandler');
const cacheService = require('../server/cache/cacheService');
const CommonUtils = require('../server/utils/commonUtils');
const User = require('../server/model/auth/user');
const secretKey = require('../server/utils/jwtUtils');

function invokeExpressApp(app, { method = 'GET', url = '/', headers = {}, body = '' }) {
    return new Promise((resolve, reject) => {
        const socket = new PassThrough();
        socket.remoteAddress = '127.0.0.1';
        const req = new http.IncomingMessage(socket);
        req.method = method;
        req.url = url;
        req.headers = Object.fromEntries(
            Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
        );
        if (body && !req.headers['content-length']) {
            req.headers['content-length'] = String(Buffer.byteLength(body));
        }

        const res = new http.ServerResponse(req);
        const rawChunks = [];
        const origWrite = res.write.bind(res);
        const origEnd = res.end.bind(res);
        res.assignSocket(socket);

        res.write = (chunk, encoding, cb) => {
            if (chunk) rawChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
            return origWrite(chunk, encoding, cb);
        };
        res.end = (chunk, encoding, cb) => {
            if (chunk) rawChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
            const out = origEnd(chunk, encoding, cb);
            // Strip HTTP header section if ServerResponse formatted raw wire bytes
            const fullText = Buffer.concat(rawChunks).toString('utf8');
            const sepIdx = fullText.indexOf('\r\n\r\n');
            const parsedBody = sepIdx >= 0 ? fullText.slice(sepIdx + 4) : fullText;
            resolve({
                status: res.statusCode,
                headers: res.getHeaders(),
                body: parsedBody
            });
            return out;
        };
        res.on('error', reject);

        app.handle(req, res, (err) => {
            if (err) return reject(err);
            if (!res.headersSent) res.status(404).end();
        });

        if (body) {
            req.push(body);
        }
        req.push(null);
    });
}

test('api.js security headers, malformed cookies, Option 1 body limits, and error middleware', async () => {
    const { app } = loadApi;
    app.post('/__test/echo', (req, res) => res.json({ size: JSON.stringify(req.body).length, cookies: req.cookies }));
    app.post('/rest/ins/__test/echo', (req, res) => res.json({ size: JSON.stringify(req.body).length }));
    app.use((err, req, res, next) => {
        if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request payload too large' });
        next(err);
    });

    // 1. Security headers + X-Request-Id + malformed Cookie resilience
    const res1 = await invokeExpressApp(app, {
        method: 'POST',
        url: '/__test/echo',
        headers: {
            'Content-Type': 'application/json',
            'Cookie': 'bad=%E0%A4%A; good=ok'
        },
        body: JSON.stringify({ hello: 'world' })
    });
    assert.equal(res1.status, 200);
    assert.ok(res1.headers['x-request-id']);
    assert.equal(res1.headers['x-content-type-options'], 'nosniff');
    assert.equal(res1.headers['x-powered-by'], undefined);
    assert.equal(JSON.parse(res1.body).cookies.good, 'ok');

    // 2. Option 1: >1MB JSON rejected on normal routes (413), allowed on /rest/ins/*
    const largePayload = JSON.stringify({ data: 'a'.repeat(1.5 * 1024 * 1024) });
    const normalRes = await invokeExpressApp(app, {
        method: 'POST',
        url: '/__test/echo',
        headers: { 'Content-Type': 'application/json' },
        body: largePayload
    });
    assert.equal(normalRes.status, 413);

    const insRes = await invokeExpressApp(app, {
        method: 'POST',
        url: '/rest/ins/__test/echo',
        headers: { 'Content-Type': 'application/json' },
        body: largePayload
    });
    assert.equal(insRes.status, 200);
});

test('authController handles malformed decodeBase64 payloads and missing applicationSetting safely', async () => {
    const createMockRes = () => {
        const out = { statusCode: 200, payload: null };
        return {
            status(code) { out.statusCode = code; return this; },
            send(data) { out.payload = data; return out; },
            json(data) { out.payload = data; return out; },
            _out: out
        };
    };

    const badRes = createMockRes();
    await AuthController.login({ body: '%%%not-base64%%%' }, badRes);
    assert.equal(badRes._out.statusCode, 400);
    assert.equal(badRes._out.payload.message, 'Invalid request payload.');

    const emptyRes = createMockRes();
    await AuthController.forgetPassword({ body: '' }, emptyRes);
    assert.equal(emptyRes._out.statusCode, 400);

    // handleSignin should not crash when applicationSetting is undefined
    const msg = AuthController.handleSignin({ lastLoginTime: new Date(), lastPasswordResetDate: new Date(), accountStatus: 'Active' }, undefined);
    assert.equal(msg, '');
});

test('authMiddleware enforces JWT on /cp?query=1 and rejects >1MB text/* payloads', async () => {
    const runMw = (pathVal, urlVal, payload) => new Promise((resolve) => {
        const req = new PassThrough();
        req.path = pathVal;
        req.originalUrl = urlVal;
        req.headers = { 'content-type': 'text/plain' };
        req.is = (t) => t === 'text/*';
        const out = { statusCode: 200, payload: null, nextCalled: false };
        const res = {
            status(c) { out.statusCode = c; return this; },
            json(d) { out.payload = d; resolve(out); return this; }
        };
        authMiddleware(req, res, () => {
            out.nextCalled = true;
            resolve(out);
        });
        req.end(payload);
    });

    // Query-string bypass check: /rest/login/cp?x=1 must require JWT
    const cpOut = await runMw('/cp', '/rest/login/cp?x=1', 'e30=');
    assert.equal(cpOut.statusCode, 401);
    assert.equal(cpOut.nextCalled, false);

    // Oversized text/* stream check (>1MB)
    const hugeOut = await runMw('/signIn', '/rest/login/signIn', 'A'.repeat(1.2 * 1024 * 1024));
    assert.equal(hugeOut.statusCode, 413);
    assert.equal(hugeOut.nextCalled, false);
});

test('authenticateJWT blocks alg:none and accepts valid HS256 access tokens', () => {
    const runJwt = (token) => {
        const req = { headers: { authorization: `Bearer ${token}` }, cookies: {} };
        const out = { statusCode: 200, payload: null, nextCalled: false };
        const res = {
            status(c) { out.statusCode = c; return this; },
            json(d) { out.payload = d; return this; }
        };
        authenticateJWT(req, res, () => { out.nextCalled = true; });
        return { out, req };
    };

    const unsignedHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const unsignedBody = Buffer.from(JSON.stringify({ email: 'attacker@example.com' })).toString('base64url');
    const noneToken = `${unsignedHeader}.${unsignedBody}.`;

    const resNone = runJwt(noneToken);
    assert.equal(resNone.out.statusCode, 401);
    assert.equal(resNone.out.nextCalled, false);

    const validToken = jwt.sign({ email: 'user@example.com', type: 'access' }, secretKey.key, { expiresIn: '5m' });
    const resValid = runJwt(validToken);
    assert.equal(resValid.out.nextCalled, true);
    assert.equal(resValid.req.user.email, 'user@example.com');
});

test('QueryHandler escapes regex metacharacters to prevent SyntaxError/ReDoS', () => {
    const qh = new QueryHandler();
    const evilInput = '(a+)+$[';
    const q = qh.handleOperator('name', 'CONTAINS_IGNORE_CASE', evilInput, 'string');
    assert.ok(q.name.$regex instanceof RegExp);
    assert.equal(q.name.$regex.test('prefix (a+)+$[ suffix'), true);
    assert.equal(q.name.$regex.test('aaaaaaaaaaaaaa!'), false);
});

test('RetrievalQueryHandler enriches default criteria using lowercase switch cases', () => {
    const rqh = new RetrievalQueryHandler();
    cacheService.pojoMap.set('sample_col', {
        pojo: {
            level: 'REFCODE',
            enrich_query_with: ['APPID', 'BRANCH', 'CREATED_BY']
        },
        expiry: Date.now() + 60000
    });

    const query = [];
    rqh.enrichQueryWithDefaultCriteria(
        { appId: 'APP1', refCode: 'REF1', email: 'a@b.com', admin: false, branch: { _id: 'B1' }, departments: [] },
        'sample_col',
        query,
        {}
    );
    const fields = query.map((c) => `${c.field}:${c.value}`);
    assert.ok(fields.includes('refCode:REF1'));
    assert.ok(fields.includes('appId:APP1'));
    assert.ok(fields.includes('branch._id:B1'));
    assert.ok(fields.includes('createdBy:a@b.com'));
});

test('LocalStorageFileHandler blocks path traversal attempts', async () => {
    const fsHandler = new LocalStorageFileHandler();
    const saveRes = await fsHandler.saveFileToStorage('server', {
        fileData: Buffer.from('hi').toString('base64'),
        innerBucketPath: '../../outside.txt'
    });
    assert.ok(saveRes.error.includes('path traversal'));
    assert.equal(fsHandler.getFileBytes('server', '../../package.json'), null);
});

test('VersionRestController reads version asynchronously without blocking', async () => {
    const info = await VersionRestController.readVersionInformation();
    assert.ok(info);
});

test('Config supports DB_MODE (local, cluster, custom) and is deeply frozen', () => {
    const configPath = require.resolve('../server/enum/config');
    const prev = {
        DB_MODE: process.env.DB_MODE,
        DB_USER: process.env.DB_USER,
        DB_PASSWORD: process.env.DB_PASSWORD,
        DB_CLUSTER_HOST: process.env.DB_CLUSTER_HOST,
        MONGODB_URI: process.env.MONGODB_URI,
        LOCAL_MONGODB_URI: process.env.LOCAL_MONGODB_URI
    };

    const loadFreshConfig = () => {
        delete require.cache[configPath];
        return require(configPath);
    };

    try {
        process.env.DB_MODE = 'local';
        process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
        const localCfg = loadFreshConfig();
        assert.equal(localCfg.MONGODB_URI, 'mongodb://127.0.0.1:27017');
        assert.equal(Object.isFrozen(localCfg), true);
        assert.equal(Object.isFrozen(localCfg.AUTH), true);

        process.env.DB_MODE = 'cluster';
        process.env.DB_USER = 'testuser';
        process.env.DB_PASSWORD = 'p@ss';
        process.env.DB_CLUSTER_HOST = 'cluster0.example.mongodb.net';
        const clusterCfg = loadFreshConfig();
        assert.equal(clusterCfg.MONGODB_URI, 'mongodb+srv://testuser:p%40ss@cluster0.example.mongodb.net');

        process.env.DB_MODE = 'custom';
        process.env.MONGODB_URI = 'mongodb://prod-db.internal:27017/mydb';
        const customCfg = loadFreshConfig();
        assert.equal(customCfg.MONGODB_URI, 'mongodb://prod-db.internal:27017/mydb');
    } finally {
        for (const [k, v] of Object.entries(prev)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
        delete require.cache[configPath];
    }
});

test('QueueManagerHandler, CacheService, CommonUtils, and User password hashing parity', async () => {
    cacheService.set('test_key', 'val', 60);
    assert.equal(cacheService.get('test_key'), 'val');
    cacheService.delete('test_key');
    assert.equal(cacheService.cacheTimers.size, 0);

    const utils = new CommonUtils();
    assert.equal(utils.getChildJSONObjectFromField({ x: { y: 99 } }, ['x', 'y'], 0, 1), 99);

    const user = new User({ name: 'Test', email: 'test@example.com' });
    await user.setPassword('StrongPass!1');
    assert.equal(await user.validPassword('StrongPass!1'), true);
    assert.equal(await user.validPassword('WrongPass'), false);

    const qm = new QueueManagerHandler();
    const order = [];
    qm.processTask = async (t) => {
        await new Promise((r) => setTimeout(r, t.delay));
        order.push(t.id);
    };
    await new Promise((resolve) => {
        let count = 0;
        const done = () => { if (++count === 3) resolve(); };
        qm.addTask({ id: 1, delay: 20 }, done);
        qm.addTask({ id: 2, delay: 5 }, done);
        qm.addTask({ id: 3, delay: 1 }, done);
    });
    assert.deepEqual(order, [1, 2, 3]);
});
