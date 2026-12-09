const { createLogger, format, transports } = require('winston');
const { combine, timestamp, label, printf, errors } = format;

// Define your custom format
const myFormat = printf(({ level, message, label: logLabel, timestamp: ts, stack, ...meta }) => {
  const metaStr = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
  return `${ts} [${logLabel}] ${level}: ${stack || message}${metaStr}`;
});

// Create the logger with bounded rotating file sizes to avoid unbounded disk growth
const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: combine(
    errors({ stack: true }),
    label({ label: 'node-server' }),
    timestamp(),
    myFormat
  ),
  transports: [
    new transports.Console(),
    new transports.File({
      filename: 'error.log',
      level: 'error',
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true
    }),
    new transports.File({
      filename: 'combined.log',
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
      tailable: true
    })
  ]
});

module.exports = logger;
