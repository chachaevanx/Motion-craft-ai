const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

// ======================================
// GET SIGNED-IN USER PROFILE
// GET /api/profile
// ======================================

router.get("/", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                u.id,
                u.full_name,
                u.email,
                u.email_verified,
                u.account_status,
                u.created_at,
                u.last_login_at,
                COALESCE(c.purchased_credits, 0) AS purchased_credits,
                COALESCE(c.bonus_credits, 0) AS bonus_credits
             FROM users u
             LEFT JOIN credit_accounts c
                ON c.user_id = u.id
             WHERE u.id = $1
             LIMIT 1`,
            [req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Account profile was not found."
            });
        }

        const user = result.rows[0];

        const purchased = Number(user.purchased_credits);
        const bonus = Number(user.bonus_credits);

        return res.json({
            success: true,
            profile: {
                id: user.id,
                full_name: user.full_name,
                email: user.email,
                email_verified: user.email_verified,
                account_status: user.account_status,
                created_at: user.created_at,
                last_login_at: user.last_login_at
            },
            credits: {
                purchased,
                bonus,
                total: purchased + bonus
            }
        });

    } catch (error) {
        console.error("Profile error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve your profile."
        });
    }
});

// ======================================
// GET CREDIT TRANSACTION HISTORY
// GET /api/profile/transactions
// ======================================

router.get("/transactions", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                transaction_type,
                purchased_change,
                bonus_change,
                description,
                reference_id,
                created_at
             FROM credit_transactions
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 50`,
            [req.user.id]
        );

        return res.json({
            success: true,
            transactions: result.rows.map(transaction => ({
                ...transaction,
                purchased_change: Number(transaction.purchased_change),
                bonus_change: Number(transaction.bonus_change)
            }))
        });

    } catch (error) {
        console.error("Transaction history error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve transaction history."
        });
    }
});

module.exports = router;
