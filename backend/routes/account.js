const express = require("express");
const bcrypt = require("bcryptjs");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

// ======================================
// GET ACCOUNT DETAILS
// GET /api/account
// ======================================

router.get("/", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                full_name,
                email,
                email_verified,
                account_status,
                created_at,
                last_login_at
             FROM users
             WHERE id = $1`,
            [req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Account not found."
            });
        }

        return res.json({
            success: true,
            account: result.rows[0]
        });

    } catch (error) {
        console.error("Account retrieval error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve account information."
        });
    }
});

// ======================================
// UPDATE ACCOUNT NAME
// PATCH /api/account/profile
// ======================================

router.patch("/profile", async (req, res) => {
    const { full_name } = req.body;

    if (
        typeof full_name !== "string" ||
        full_name.trim().length < 2 ||
        full_name.trim().length > 120
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid name between 2 and 120 characters."
        });
    }

    try {
        const result = await pool.query(
            `UPDATE users
             SET full_name = $1,
                 updated_at = NOW()
             WHERE id = $2
               AND account_status = 'active'
             RETURNING id, full_name, email`,
            [full_name.trim(), req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Active account not found."
            });
        }

        return res.json({
            success: true,
            message: "Profile updated successfully.",
            account: result.rows[0]
        });

    } catch (error) {
        console.error("Profile update error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update profile."
        });
    }
});

// ======================================
// CHANGE PASSWORD
// PATCH /api/account/password
// ======================================

router.patch("/password", async (req, res) => {
    const {
        current_password,
        new_password
    } = req.body;

    if (
        typeof current_password !== "string" ||
        typeof new_password !== "string" ||
        new_password.length < 8 ||
        new_password.length > 72
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter your current password and a new password of 8–72 characters."
        });
    }

    try {
        const result = await pool.query(
            `SELECT password_hash
             FROM users
             WHERE id = $1
               AND account_status = 'active'`,
            [req.user.id]
        );

        if (!result.rows.length || !result.rows[0].password_hash) {
            return res.status(400).json({
                success: false,
                message: "Password changes are unavailable for this login method."
            });
        }

        const validPassword = await bcrypt.compare(
            current_password,
            result.rows[0].password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                success: false,
                message: "Your current password is incorrect."
            });
        }

        const passwordHash = await bcrypt.hash(new_password, 12);

        await pool.query(
            `UPDATE users
             SET password_hash = $1,
                 updated_at = NOW()
             WHERE id = $2`,
            [passwordHash, req.user.id]
        );

        return res.json({
            success: true,
            message: "Password changed successfully."
        });

    } catch (error) {
        console.error("Password update error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to change password."
        });
    }
});

// ======================================
// DELETE ACCOUNT
// DELETE /api/account
// ======================================

router.delete("/", async (req, res) => {
    const { password, confirmation } = req.body;

    if (confirmation !== "DELETE MY ACCOUNT") {
        return res.status(400).json({
            success: false,
            message: "Type DELETE MY ACCOUNT to confirm deletion."
        });
    }

    if (typeof password !== "string" || !password) {
        return res.status(400).json({
            success: false,
            message: "Enter your password to confirm account deletion."
        });
    }

    try {
        const result = await pool.query(
            `SELECT password_hash
             FROM users
             WHERE id = $1
               AND account_status = 'active'`,
            [req.user.id]
        );

        if (!result.rows.length || !result.rows[0].password_hash) {
            return res.status(400).json({
                success: false,
                message: "Account deletion requires password authentication."
            });
        }

        const validPassword = await bcrypt.compare(
            password,
            result.rows[0].password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                success: false,
                message: "Password confirmation failed."
            });
        }

        await pool.query(
            `UPDATE users
             SET account_status = 'deleted',
                 email = CONCAT('deleted_', id, '@invalid.motioncraft'),
                 full_name = 'Deleted User',
                 password_hash = NULL,
                 updated_at = NOW()
             WHERE id = $1`,
            [req.user.id]
        );

        return res.json({
            success: true,
            message: "Account deletion has been processed. Please sign out."
        });

    } catch (error) {
        console.error("Account deletion error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to process account deletion."
        });
    }
});

module.exports = router;
              
