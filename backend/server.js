'use strict';

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { pool, testDatabaseConnection } = require('./config/database');

const app = express();
const PORT = process.env.PORT || 10000;

// --------------------------------------------------
// CORS CONFIGURATION
// --------------------------------------------------
const allowedOrigins = new Set([
  'https://chachaevanx.github.io',
  'https://chachaevx.github.io',
  'http://localhost:3000',
  'http://localhost:5500'
]);

// Add FRONTEND_URL from Render environment variables.
if (process.env.FRONTEND_URL) {
  try {
    allowedOrigins.add(
      new URL(process.env.FRONTEND_URL).origin
    );
  } catch (error) {
    console.error('Invalid FRONTEND_URL:', process.env.FRONTEND_URL);
  }
}

const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests without an Origin header, such as server-to-server.
    if (!origin) {
      return callback(null, true);
    }

    let normalizedOrigin;

    try {
      normalizedOrigin = new URL(origin).origin;
    } catch (error) {
      console.error('Invalid request origin:', origin);
      return callback(new Error('Invalid CORS origin'));
    }

    if (allowedOrigins.has(normalizedOrigin)) {
      return callback(null, true);
    }

    console.error('Blocked by CORS:', origin);
    return callback(new Error('Origin not allowed by CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'Accept',
    'X-Requested-With'
  ],
  optionsSuccessStatus: 204
};

// CORS must run before routes.
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

// --------------------------------------------------
// SECURITY AND GENERAL MIDDLEWARE
// --------------------------------------------------

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));

// Attach database pool to requests.
app.use((req, res, next) => {
  req.db = pool;
  next();
});

// --------------------------------------------------
// HEALTH CHECKS
// --------------------------------------------------

app.get('/', (req, res) => {
  res.json({
    service: 'MotionCraft AI API',
    status: 'online'
  });
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');

    res.json({
      status: 'healthy',
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Health check failed:', error.message);

    res.status(503).json({
      status: 'unhealthy',
      database: 'disconnected'
    });
  }
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');

    res.json({
      service: 'MotionCraft AI API',
      status: 'online',
      database: 'connected'
    });
  } catch (error) {
    console.error('API health check failed:', error.message);

    res.status(503).json({
      service: 'MotionCraft AI API',
      status: 'error',
      database: 'disconnected'
    });
  }
});

app.get('/api/health/database', async (req, res) => {
  try {
    await pool.query('SELECT 1');

    res.json({
      status: 'connected',
      database: 'Neon PostgreSQL'
    });
  } catch (error) {
    res.status(503).json({
      status: 'disconnected',
      message: 'Database connection failed'
    });
  }
});

app.get('/api/auth/status', (req, res) => {
  res.json({
    service: 'MotionCraft AI Authentication',
    status: 'available'
  });
});

// --------------------------------------------------
// API ROUTES
// --------------------------------------------------

const routes = [
  ['/api/auth', './routes/auth'],
  ['/api/profile', './routes/profile'],
  ['/api/projects', './routes/projects'],
  ['/api/credits', './routes/credits'],
  ['/api/referrals', './routes/referrals'],
  ['/api/payments', './routes/payments'],
  ['/api/admin', './routes/admin'],
  ['/api/generation', './routes/generation'],
  ['/api/storage', './routes/storage'],
  ['/api/notifications', './routes/notifications'],
  ['/api/support', './routes/support'],
  ['/api/account', './routes/account'],
  ['/api/gallery', './routes/gallery'],
  ['/api/contact', './routes/contact'],
  ['/api/characters', './routes/characters'],
  ['/api/media', './routes/media'],
  ['/api/exports', './routes/exports']
];

for (const [path, routeFile] of routes) {
  try {
    app.use(path, require(routeFile));
    console.log(`Loaded route: ${path}`);
  } catch (error) {
    console.error(`Failed to load route ${path}:`, error);
    throw error;
  }
}

// --------------------------------------------------
// 404 HANDLER
// --------------------------------------------------

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found',
    path: req.originalUrl
  });
});

// --------------------------------------------------
// GLOBAL ERROR HANDLER
// --------------------------------------------------

app.use((error, req, res, next) => {
  console.error('Server error:', error.message);

  if (error.message === 'Origin not allowed by CORS' ||
      error.message === 'Invalid CORS origin') {
    return res.status(403).json({
      success: false,
      message: error.message
    });
  }

  res.status(error.status || 500).json({
    success: false,
    message: error.status && error.status < 500
      ? error.message
      : 'Internal server error'
  });
});

// --------------------------------------------------
// START SERVER
// --------------------------------------------------

async function startServer() {
  try {
    const databaseConnected = await testDatabaseConnection();

    console.log(
      databaseConnected
        ? 'Neon database connected.'
        : 'Database connection test did not succeed.'
    );

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`MotionCraft AI API running on port ${PORT}`);
      console.log('Allowed frontend origins:', [...allowedOrigins]);
    });
  } catch (error) {
    console.error('Server startup failed:', error);
    process.exit(1);
  }
}

startServer();

// --------------------------------------------------
// GRACEFUL SHUTDOWN
// --------------------------------------------------

async function shutdown(signal) {
  console.log(`${signal} received. Shutting down...`);

  try {
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('Shutdown error:', error);
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
