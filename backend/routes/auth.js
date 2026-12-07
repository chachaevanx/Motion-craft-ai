const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error(
        "JWT_SECRET must be configured and contain at least 32 characters."
    );
}

const TOKEN_EXPIRY = "7d";

function createToken(user) {
    return jwt.sign(
        {
            email: user.email
        },
        JWT_SECRET,
        {
            subject: user.id,
            issuer: "motioncraft-ai",
            audience: "motioncraft-ai-users",
            expiresIn: TOKEN_EXPIRY
        }
    );
}

function publicUser(user) {
    return {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        email_verified: user.email_verified,
        created_at: user.created_at
    };
}

// ======================================
// REGISTER
// POST /api/auth/register
// ======================================

router.post("/register", async (req, res) => {
    const db = req.db;

    if (!db) {
        return res.status(503).json({
            success: false,
            message: "Database is not available."
        });
    }

    const fullName =
        typeof req.body.full_name === "string"
            ? req.body.full_name.trim()
            : "";

    const email =
        typeof req.body.email === "string"
            ? req.body.email.trim().toLowerCase()
            : "";

    const password =
        typeof req.body.password === "string"
            ? req.body.password
            : "";

    if (!fullName || fullName.length > 150) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid full name."
        });
    }

    if (
        !email ||
        email.length > 255 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid email address."
        });
    }

    if (password.length < 8 || password.length > 72) {
        return res.status(400).json({
            success: false,
            message: "Password must contain 8 to 72 characters."
        });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `INSERT INTO users
                (full_name, email, password_hash)
             VALUES ($1, $2, $3)
             RETURNING id, full_name, email, email_verified, created_at`,
            [fullName, email, passwordHash]
        );

        const user = result.rows[0];

        // Create the user's credit account.
        await client.query(
            `INSERT INTO credit_accounts
                (user_id, purchased_credits, bonus_credits)
             VALUES ($1, 0, 10)`,
            [user.id]
        );

        // Record the one-time signup bonus.
        await client.query(
            `INSERT INTO credit_transactions
                (user_id, transaction_type, purchased_change,
                 bonus_change, description, idempotency_key)
             VALUES ($1, 'signup_bonus', 0, 10, $2, $3)`,
            [
                user.id,
                "MotionCraft AI new account bonus",
                `signup-${user.id}`
            ]
        );

        await client.query("COMMIT");

        const token = createToken(user);

        return res.status(201).json({
            success: true,
            message: "Account created successfully.",
            token,
            user: publicUser(user),
            credits: {
                purchased: 0,
                bonus: 10,
                total: 10
            }
        });

    } catch (error) {
        await client.query("ROLLBACK");

        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists."
            });
        }

        console.error("Registration error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to create your account."
        });

    } finally {
        client.release();
    }
});

// ======================================
// LOGIN
// POST /api/auth/login
// ======================================

router.post("/login", async (req, res) => {
    const db = req.db;

    if (!db) {
        return res.status(503).json({
            success: false,
            message: "Database is not available."
        });
    }

    const email =
        typeof req.body.email === "string"
            ? req.body.email.trim().toLowerCase()
            : "";

    const password =
        typeof req.body.password === "string"
            ? req.body.password
            : "";

    if (!email || !password) {
        return res.status(400).json({
            success: false,
            message: "Email and password are required."
        });
    }

    try {
        const result = await db.query(
            `SELECT id, full_name, email, password_hash,
                    email_verified, account_status, created_at
             FROM users
             WHERE LOWER(email) = $1
             LIMIT 1`,
            [email]
        );

        const user = result.rows[0];

        if (!user) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!passwordMatches) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        if (user.account_status !== "active") {
            return res.status(403).json({
                success: false,
                message: "This account is not currently available."
            });
        }

        await db.query(
            `UPDATE users
             SET last_login_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1`,
            [user.id]
        );

        const token = createToken(user);

        return res.json({
            success: true,
            message: "Login successful.",
            token,
            user: publicUser(user)
        });

    } catch (error) {
        console.error("Login error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to complete login."
        });
    }
});

module.exports = router;
      
