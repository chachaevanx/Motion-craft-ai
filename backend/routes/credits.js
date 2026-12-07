const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

// ======================================
// GET CREDIT BALANCE
// GET /api/credits/balance
// ======================================

router.get("/balance", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                purchased_credits,
                bonus_credits
             FROM credit_accounts
             WHERE user_id = $1
             LIMIT 1`,
            [req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Credit account not found."
            });
        }

        const purchased = Number(
            result.rows[0].purchased_credits
        );

        const bonus = Number(
            result.rows[0].bonus_credits
        );

        return res.json({
            success: true,
            credits: {
                purchased,
                bonus,
                total: purchased + bonus
            }
        });

    } catch (error) {
        console.error("Credit balance error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve credit balance."
        });
    }
});

// ======================================
// GET CREDIT TRANSACTION HISTORY
// GET /api/credits/transactions
// ======================================

router.get("/transactions", async (req, res) => {
    const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 20, 1),
        50
    );

    const offset = Math.max(
        parseInt(req.query.offset, 10) || 0,
        0
    );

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
             LIMIT $2 OFFSET $3`,
            [req.user.id, limit, offset]
        );

        return res.json({
            success: true,
            transactions: result.rows.map(item => ({
                ...item,
                purchased_change: Number(item.purchased_change),
                bonus_change: Number(item.bonus_change)
            })),
            pagination: {
                limit,
                offset,
                returned: result.rows.length
            }
        });

    } catch (error) {
        console.error("Credit transactions error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve credit transactions."
        });
    }
});

module.exports = router;
  
