const authenticateJWT = require("./authenticateJWT");

const MAX_AUTH_TEXT_BODY_BYTES = 1024 * 1024; // 1MB limit for auth text/* payloads

// authMiddleware.js
module.exports = function(req, res, next) {
    const lastPath = req.path.split('/').filter(Boolean).at(-1);
    if (req.is('text/*')) {
      const chunks = [];
      let totalBytes = 0;
      let abortedOrTooLarge = false;

      const onData = (chunk) => {
        if (abortedOrTooLarge) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MAX_AUTH_TEXT_BODY_BYTES) {
          abortedOrTooLarge = true;
          cleanup();
          return res.status(413).json({ message: 'Request payload too large' });
        }
        chunks.push(buf);
      };

      const onEnd = () => {
        if (abortedOrTooLarge) return;
        cleanup();
        req.body = Buffer.concat(chunks).toString('utf8');
        if (lastPath === 'cp') {
          return authenticateJWT(req, res, next);
        }
        next();
      };

      const onError = (err) => {
        if (abortedOrTooLarge) return;
        cleanup();
        next(err);
      };

      const onAborted = () => {
        abortedOrTooLarge = true;
        cleanup();
      };

      const cleanup = () => {
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', onError);
        req.off('aborted', onAborted);
      };

      req.on('data', onData);
      req.on('end', onEnd);
      req.on('error', onError);
      req.on('aborted', onAborted);
    } else {
      next();
    }
};