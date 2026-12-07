const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

// ======================================
// GET USER NOTIFICATIONS
// GET /api/notifications
// ======================================

router.get("/", async (req, res) => {
    try {
        const limit = Math.min(
            Math.max(parseInt(req.query.limit, 10) || 30, 1),
            100
        );

        const result = await pool.query(
            `SELECT
                id,
                title,
                message,
                notification_type,
                is_read,
                related_id,
                created_at
             FROM notifications
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT $2`,
            [req.user.id, limit]
        );

        return res.json({
            success: true,
            notifications: result.rows
        });

    } catch (error) {
        console.error("Notification retrieval error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve notifications."
        });
    }
});

// ======================================
// GET UNREAD NOTIFICATION COUNT
// GET /api/notifications/unread-count
// ======================================

router.get("/unread-count", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT COUNT(*) AS unread_count
             FROM notifications
             WHERE user_id = $1
               AND is_read = FALSE`,
            [req.user.id]
        );

        return res.json({
            success: true,
            unread_count: Number(result.rows[0].unread_count)
        });

    } catch (error) {
        console.error("Unread count error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve unread notifications."
        });
    }
});

// ======================================
// MARK ONE NOTIFICATION AS READ
// PATCH /api/notifications/:id/read
// ======================================

router.patch("/:id/read", async (req, res) => {
    try {
        const result = await pool.query(
            `UPDATE notifications
             SET is_read = TRUE
             WHERE id = $1
               AND user_id = $2
             RETURNING id, is_read`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Notification not found."
            });
        }

        return res.json({
            success: true,
            notification: result.rows[0]
        });

    } catch (error) {
        console.error("Mark notification read error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update notification."
        });
    }
});

// ======================================
// MARK ALL NOTIFICATIONS AS READ
// PATCH /api/notifications/read-all
// ======================================

router.patch("/read-all", async (req, res) => {
    try {
        await pool.query(
            `UPDATE notifications
             SET is_read = TRUE
             WHERE user_id = $1
               AND is_read = FALSE`,
            [req.user.id]
        );

        return res.json({
            success: true,
            message: "All notifications marked as read."
        });

    } catch (error) {
        console.error("Mark all notifications error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update notifications."
        });
    }
});

// ======================================
// DELETE A NOTIFICATION
// DELETE /api/notifications/:id
// ======================================

router.delete("/:id", async (req, res) => {
    try {
        const result = await pool.query(
            `DELETE FROM notifications
             WHERE id = $1
               AND user_id = $2
             RETURNING id`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Notification not found."
            });
        }

        return res.json({
            success: true,
            message: "Notification deleted."
        });

    } catch (error) {
        console.error("Notification deletion error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to delete notification."
        });
    }
});

module.exports = router;
          
