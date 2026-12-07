'use strict';

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const { pool, testDatabaseConnection } = require('./config/database');

const app = express();
const PORT = process.env.PORT || 10000;

// ==========================================
// SECURITY AND MIDDLEWARE
// ==========================================

app.disable('x-powered-by');

app.use(helmet());

const allowedOrigins = [
  'https://chachaevx.github.io',
  'http://localhost:3000',
  'http://localhost:5500',
  process.env.FRONTEND_URL
].filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error('Origin not allowed by CORS'));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Report-Access-Token'
  ],
  credentials: true
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));

// Make the shared Neon database pool available to routes.
app.use((req, res, next) => {
  req.db = pool;
  next();
});

// ==========================================
// HEALTH CHECKS
// ==========================================

app.get('/', (req, res) => {
  res.json({
    service: 'MotionCraft AI API',
    status: 'online',
    version: '1.0.0'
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
    res.status(503).json({
      service: 'MotionCraft AI API',
      status: 'degraded',
      database: 'disconnected'
    });
  }
});

// ==========================================
// API ROUTES
// ==========================================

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

for (const [path, modulePath] of routes) {
  try {
    const router = require(modulePath);
    app.use(path, router);
    console.log(`Route loaded: ${path}`);
  } catch (error) {
    console.error(`Failed to load route ${path}:`, error.message);
    throw error;
  }
}

// ==========================================
// UNKNOWN API ENDPOINT
// ==========================================

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found'
  });
});

// ==========================================
// GENERAL 404
// ==========================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Resource not found'
  });
});

// ==========================================
// ERROR HANDLER
// ==========================================

app.use((error, req, res, next) => {
  console.error('Server error:', error);

  if (res.headersSent) {
    return next(error);
  }

  res.status(error.status || 500).json({
    success: false,
    message:
      process.env.NODE_ENV === 'production'
        ? 'An internal server error occurred'
        : error.message
  });
});

// ==========================================
// START SERVER
// ==========================================

async function startServer() {
  try {
    await testDatabaseConnection();

    console.log('Neon database connection successful.');

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`MotionCraft AI API running on port ${PORT}`);
      console.log('Server status: online');
    });
  } catch (error) {
    console.error('Unable to start server:', error.message);
    process.exit(1);
  }
}

startServer();

// ==========================================
// GRACEFUL SHUTDOWN
// ==========================================

async function shutdown() {
  console.log('Shutting down MotionCraft AI API...');

  try {
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error('Shutdown error:', error.message);
    process.exit(1);
  }
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
