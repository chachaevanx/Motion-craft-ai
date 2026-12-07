'use strict';

const express = require('express');
const crypto = require('crypto');

const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/database');

const router = express.Router();

// All administrator routes require authentication.
router.use(requireAuth);

// ======================================
// ADMIN ACCESS CONTROL
// ======================================

async function requireAdmin(req, res, next) {
    try {
        const result = await pool.query(
            `SELECT role, account_status
             FROM users
             WHERE id = $1
             LIMIT 1`,
            [req.user.id]
        );

        const user = result.rows[0];

        if (
            !user ||
            user.account_status !== 'active' ||
            user.role !== 'admin'
        ) {
            return res.status(403).json({
                success: false,
                message: 'Administrator permission is required.'
            });
        }

        next();

    } catch (error) {
        console.error('Admin permission error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to verify administrator permissions.'
        });
    }
}

router.use(requireAdmin);

// ======================================
// DASHBOARD STATISTICS
// GET /api/admin/statistics
// ======================================

router.get('/statistics', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                (SELECT COUNT(*)
                 FROM users
                 WHERE account_status = 'active') AS active_users,

                (SELECT COUNT(*)
                 FROM users) AS total_users,

                (SELECT COUNT(*)
                 FROM projects) AS total_projects,

                (SELECT COUNT(*)
                 FROM generation_jobs) AS total_generation_jobs,

                (SELECT COUNT(*)
                 FROM payments
                 WHERE status = 'completed') AS successful_payments,

                (SELECT COALESCE(SUM(amount), 0)
                 FROM payments
                 WHERE status = 'completed') AS total_revenue,

                (SELECT COUNT(*)
                 FROM payments
                 WHERE status = 'pending') AS pending_payments
        `);

        return res.json({
            success: true,
            statistics: result.rows[0]
        });

    } catch (error) {
        console.error('Admin statistics error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve dashboard statistics.'
        });
    }
});

// ======================================
// VIEW USERS
// GET /api/admin/users
// ======================================

router.get('/users', async (req, res) => {
    const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 20, 1),
        100
    );

    const offset = Math.max(
        parseInt(req.query.offset, 10) || 0,
        0
    );

    try {
        const result = await pool.query(
            `SELECT
                u.id,
                u.full_name,
                u.email,
                u.role,
                u.account_status,
                u.email_verified,
                u.created_at,
                COALESCE(c.purchased_credits, 0) AS purchased_credits,
                COALESCE(c.bonus_credits, 0) AS bonus_credits
             FROM users u
             LEFT JOIN credit_accounts c
                ON c.user_id = u.id
             ORDER BY u.created_at DESC
             LIMIT $1 OFFSET $2`,
            [limit, offset]
        );

        return res.json({
            success: true,
            users: result.rows
        });

    } catch (error) {
        console.error('Admin users error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve users.'
        });
    }
});

// ======================================
// SUSPEND OR REACTIVATE USER
// PATCH /api/admin/users/:id/status
// ======================================

router.patch('/users/:id/status', async (req, res) => {
    const status = req.body.status;
    const targetUserId = req.params.id;

    if (!['active', 'suspended'].includes(status)) {
        return res.status(400).json({
            success: false,
            message: 'Status must be active or suspended.'
        });
    }

    if (String(targetUserId) === String(req.user.id)) {
        return res.status(400).json({
            success: false,
            message: 'You cannot change your own account status.'
        });
    }

    try {
        const result = await pool.query(
            `UPDATE users
             SET account_status = $1,
                 updated_at = NOW()
             WHERE id = $2
             RETURNING id, full_name, email, account_status`,
            [status, targetUserId]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: 'User not found.'
            });
        }

        return res.json({
            success: true,
            message: 'User account status updated.',
            user: result.rows[0]
        });

    } catch (error) {
        console.error('Admin status update error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to update account status.'
        });
    }
});

// ======================================
// VIEW PAYMENTS
// GET /api/admin/payments
// ======================================

router.get('/payments', async (req, res) => {
    const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 20, 1),
        100
    );

    const offset = Math.max(
        parseInt(req.query.offset, 10) || 0,
        0
    );

    try {
        const result = await pool.query(
            `SELECT
                p.id,
                p.user_id,
                u.full_name,
                u.email,
                p.phone_number AS phone,
                p.amount,
                p.credits,
                p.bonus_credits,
                p.status,
                p.mpesa_receipt_number,
                p.created_at
             FROM payments p
             JOIN users u
                ON u.id = p.user_id
             ORDER BY p.created_at DESC
             LIMIT $1 OFFSET $2`,
            [limit, offset]
        );

        return res.json({
            success: true,
            payments: result.rows
        });

    } catch (error) {
        console.error('Admin payments error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve payment records.'
        });
    }
});

// ======================================
// ADJUST USER CREDITS
// POST /api/admin/users/:id/credits
// ======================================

router.post('/users/:id/credits', async (req, res) => {
    const purchasedChange = Number(
        req.body.purchased_change ?? 0
    );

    const bonusChange = Number(
        req.body.bonus_change ?? 0
    );

    const description =
        typeof req.body.description === 'string'
            ? req.body.description.trim()
            : '';

    const reference = req.body.reference_id || null;

    if (
        !Number.isSafeInteger(purchasedChange) ||
        !Number.isSafeInteger(bonusChange) ||
        purchasedChange < -100000 ||
        purchasedChange > 100000 ||
        bonusChange < -100000 ||
        bonusChange > 100000 ||
        (purchasedChange === 0 && bonusChange === 0)
    ) {
        return res.status(400).json({
            success: false,
            message: 'Enter valid non-zero credit adjustments.'
        });
    }

    if (!description || description.length > 300) {
        return res.status(400).json({
            success: false,
            message: 'Provide a reason for this adjustment.'
        });
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const userResult = await client.query(
            `SELECT id
             FROM users
             WHERE id = $1
             LIMIT 1`,
            [req.params.id]
        );

        if (!userResult.rows.length) {
            await client.query('ROLLBACK');

            return res.status(404).json({
                success: false,
                message: 'User not found.'
            });
        }

        const accountResult = await client.query(
            `SELECT purchased_credits, bonus_credits
             FROM credit_accounts
             WHERE user_id = $1
             FOR UPDATE`,
            [req.params.id]
        );

        if (!accountResult.rows.length) {
            await client.query('ROLLBACK');

            return res.status(404).json({
                success: false,
                message: 'User credit account not found.'
            });
        }

        const account = accountResult.rows[0];

        const newPurchased =
            Number(account.purchased_credits) + purchasedChange;

        const newBonus =
            Number(account.bonus_credits) + bonusChange;

        if (
            newPurchased < 0 ||
            newBonus < 0 ||
            !Number.isSafeInteger(newPurchased) ||
            !Number.isSafeInteger(newBonus)
        ) {
            await client.query('ROLLBACK');

            return res.status(400).json({
                success: false,
                message: 'This adjustment would create an invalid credit balance.'
            });
        }

        await client.query(
            `UPDATE credit_accounts
             SET purchased_credits = $1,
                 bonus_credits = $2,
                 updated_at = NOW()
             WHERE user_id = $3`,
            [newPurchased, newBonus, req.params.id]
        );

        await client.query(
            `INSERT INTO credit_transactions (
                user_id,
                transaction_type,
                purchased_change,
                bonus_change,
                description,
                reference_id,
                idempotency_key
             )
             VALUES ($1, 'admin_adjustment', $2, $3, $4, $5, $6)`,
            [
                req.params.id,
                purchasedChange,
                bonusChange,
                description,
                reference,
                'admin-' + crypto.randomUUID()
            ]
        );

        await client.query('COMMIT');

        return res.json({
            success: true,
            message: 'Credit balance adjusted successfully.',
            credits: {
                purchased: newPurchased,
                bonus: newBonus,
                total: newPurchased + newBonus
            }
        });

    } catch (error) {
        await client.query('ROLLBACK');

        console.error('Admin credit adjustment error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to adjust user credits.'
        });

    } finally {
        client.release();
    }
});

module.exports = router;
                
