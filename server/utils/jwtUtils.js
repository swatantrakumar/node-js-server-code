const envSecret = process.env.JWT_SECRET;
if (process.env.NODE_ENV === 'production' && !envSecret) {
    throw new Error('JWT_SECRET environment variable must be set in production.');
}

// Use process.env.JWT_SECRET or fallback to a dev-only default
const secretKey = {
    key: envSecret || "e0c1dcd27b8a52533b3109e7f20d60dc956620b8d31f082c9dca614e7bdb6bfa"
};

module.exports = secretKey;