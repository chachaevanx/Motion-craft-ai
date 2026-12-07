require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { Pool } = require("pg");

const app = express();

const PORT = process.env.PORT || 10000;
const FRONTEND_URL =
    process.env.FRONTEND_URL ||
    "https://chachaevanx.github.io";

app.disable("x-powered-by");

app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

app.use(cors({
    origin: [
        FRONTEND_URL,
        "https://chachaevanx.github.io"
    ],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true
}));

app.use(express.json({ limit: "2mb" }));

app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 150,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many requests. Please try again later."
    }
}));

// DATABASE CONNECTION

let pool = null;

if (process.env.DATABASE_URL) {
    pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: {
            rejectUnauthorized: false
        },
        max: 5,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 10000
    });

    pool.on("error", (error) => {
        console.error("Unexpected database error:", error.message);
    });
}

// HEALTH CHECK

app.get("/", (req, res) => {
    res.json({
        service: "MotionCraft AI API",
        status: "online",
        database: pool ? "configured" : "not configured",
        version: "1.0.0"
    });
});

// DATABASE TEST

app.get("/api/health/database", async (req, res) => {
    if (!pool) {
        return res.status(503).json({
            success: false,
            message: "Database connection is not configured."
        });
    }

    try {
        const result = await pool.query(
            "SELECT NOW() AS server_time"
        );

        res.json({
            success: true,
            database: "connected",
            server_time: result.rows[0].server_time
        });

    } catch (error) {
        console.error("Database test failed:", error.message);

        res.status(503).json({
            success: false,
            message: "Database connection failed."
        });
    }
});

// AUTHENTICATION ROUTES

app.use((req, res, next) => {
    req.db = pool;
    next();
});

// These routes will be added in the next setup steps.
app.get("/api/auth/status", (req, res) => {
    res.json({
        success: true,
        authentication: "not yet activated",
        message: "Authentication routes are being configured."
    });
});

// 404 HANDLER

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "API endpoint not found."
    });
});

// ERROR HANDLER

app.use((error, req, res, next) => {
    console.error("Server error:", error.message);

    res.status(500).json({
        success: false,
        message: "An unexpected server error occurred."
    });
});

// START SERVER

const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`MotionCraft AI API running on port ${PORT}`);
});

async function shutdown() {
    console.log("Shutting down MotionCraft AI API...");

    server.close(async () => {
        if (pool) {
            await pool.end();
        }
        process.exit(0);
    });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
          
