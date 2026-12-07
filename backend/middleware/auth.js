const jwt = require("jsonwebtoken");
const { pool } = require("../config/database");

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
    throw new Error(
        "JWT_SECRET must be configured and contain at least 32 characters."
    );
}

async function requireAuth(req, res, next) {
    try {
        const authorization = req.headers.authorization || "";

        if (!authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Please sign in to continue."
            });
        }

        const token = authorization.substring(7).trim();

        if (!token) {
            return res.status(401).json({
                success: false,
                message: "Authentication token is missing."
            });
        }

        const decoded = jwt.verify(token, JWT_SECRET, {
            issuer: "motioncraft-ai",
            audience: "motioncraft-ai-users"
        });

        const userId = decoded.sub;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Invalid authentication token."
            });
        }

        const result = await pool.query(
            `SELECT id, full_name, email, email_verified,
                    account_status, created_at
             FROM users
             WHERE id = $1
             LIMIT 1`,
            [userId]
        );

        const user = result.rows[0];

        if (!user || user.account_status !== "active") {
            return res.status(401).json({
                success: false,
                message: "Your account is unavailable. Please sign in again."
            });
        }

        req.user = {
            id: user.id,
            full_name: user.full_name,
            email: user.email,
            email_verified: user.email_verified
        };

        next();

    } catch (error) {
        if (
            error.name === "TokenExpiredError" ||
            error.name === "JsonWebTokenError" ||
            error.name === "NotBeforeError"
        ) {
            return res.status(401).json({
                success: false,
                message: "Your session is invalid or expired. Please sign in again."
            });
        }

        console.error("Authentication error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to verify your session."
        });
    }
}

module.exports = {
    requireAuth
};
