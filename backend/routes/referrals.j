const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

// ======================================
// GET MY REFERRAL CODE AND LINK
// GET /api/referrals/my-code
// ======================================

router.get("/my-code", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT referral_code
             FROM users
             WHERE id = $1
             LIMIT 1`,
            [req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "User account not found."
            });
        }

        const code = result.rows[0].referral_code;

        if (!code) {
            return res.status(409).json({
                success: false,
                message: "Referral code has not been created for this account yet."
            });
        }

        return res.json({
            success: true,
            referral_code: code,
            referral_link:
                "https://chachaevanx.github.io/Motion-craft-ai/?ref=" +
                encodeURIComponent(code),
            rewards: {
                referrer: 10,
                new_user: 5
            }
        });

    } catch (error) {
        console.error("Referral code error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve your referral code."
        });
    }
});

// ======================================
// CLAIM A REFERRAL
// POST /api/referrals/claim
// ======================================

router.post("/claim", async (req, res) => {
    const code =
        typeof req.body.referral_code === "string"
            ? req.body.referral_code.trim().toUpperCase()
            : "";

    if (!code || code.length > 40) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid referral code."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // Lock the new user's record.
        const newUserResult = await client.query(
            `SELECT id, referral_code
             FROM users
             WHERE id = $1
             FOR UPDATE`,
            [req.user.id]
        );

        if (!newUserResult.rows.length) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Your account could not be found."
            });
        }

        // Find and lock the referring account.
        const referrerResult = await client.query(
            `SELECT id
             FROM users
             WHERE referral_code = $1
               AND account_status = 'active'
             FOR UPDATE`,
            [code]
        );

        if (!referrerResult.rows.length) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "This referral code is invalid."
            });
        }

        const referrerId = referrerResult.rows[0].id;

        if (referrerId === req.user.id) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "You cannot refer yourself."
            });
        }

        // A user can only claim one referral reward.
        const existing = await client.query(
            `SELECT id
             FROM referrals
             WHERE referred_user_id = $1
             LIMIT 1`,
            [req.user.id]
        );

        if (existing.rows.length) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                success: false,
                message: "A referral has already been claimed on this account."
            });
        }

        // Record the referral.
        await client.query(
            `INSERT INTO referrals
                (referrer_user_id, referred_user_id, referral_code,
                 referrer_reward, referred_reward, reward_status)
             VALUES ($1, $2, $3, 10, 5, 'completed')`,
            [referrerId, req.user.id, code]
        );

        // Add 10 credits to the referrer.
        await client.query(
            `UPDATE credit_accounts
             SET bonus_credits = bonus_credits + 10
             WHERE user_id = $1`,
            [referrerId]
        );

        await client.query(
            `INSERT INTO credit_transactions
                (user_id, transaction_type, purchased_change,
                 bonus_change, description, idempotency_key)
             VALUES ($1, 'referral_bonus', 0, 10, $2, $3)`,
            [
                referrerId,
                "Successful referral reward",
                `referral-referrer-${req.user.id}`
            ]
        );

        // Add 5 credits to the new user.
        await client.query(
            `UPDATE credit_accounts
             SET bonus_credits = bonus_credits + 5
             WHERE user_id = $1`,
            [req.user.id]
        );

        await client.query(
            `INSERT INTO credit_transactions
                (user_id, transaction_type, purchased_change,
                 bonus_change, description, idempotency_key)
             VALUES ($1, 'referral_bonus', 0, 5, $2, $3)`,
            [
                req.user.id,
                "New user referral reward",
                `referral-new-user-${req.user.id}`
            ]
        );

        await client.query("COMMIT");

        return res.json({
            success: true,
            message: "Referral successfully claimed.",
            rewards: {
                referrer: 10,
                new_user: 5
            }
        });

    } catch (error) {
        await client.query("ROLLBACK");

        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "This referral has already been processed."
            });
        }

        console.error("Referral claim error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to process this referral."
        });

    } finally {
        client.release();
    }
});

// ======================================
// VIEW MY REFERRAL HISTORY
// GET /api/referrals/history
// ======================================

router.get("/history", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                r.id,
                r.referral_code,
                r.referrer_reward,
                r.referred_reward,
                r.reward_status,
                r.created_at,
                u.full_name AS referred_name
             FROM referrals r
             JOIN users u
               ON u.id = r.referred_user_id
             WHERE r.referrer_user_id = $1
             ORDER BY r.created_at DESC
             LIMIT 100`,
            [req.user.id]
        );

        return res.json({
            success: true,
            referrals: result.rows
        });

    } catch (error) {
        console.error("Referral history error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve referral history."
        });
    }
});

module.exports = router;
