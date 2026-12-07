const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

const VALID_CATEGORIES = [
    "account",
    "payments",
    "credits",
    "generation",
    "technical",
    "storage",
    "privacy",
    "other"
];

// ======================================
// CREATE SUPPORT TICKET
// POST /api/support
// ======================================

router.post("/", async (req, res) => {
    const {
        subject,
        message,
        category
    } = req.body;

    if (
        typeof subject !== "string" ||
        !subject.trim() ||
        subject.trim().length > 180
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a subject of up to 180 characters."
        });
    }

    if (
        typeof message !== "string" ||
        !message.trim() ||
        message.trim().length > 5000
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a message of up to 5,000 characters."
        });
    }

    const selectedCategory = VALID_CATEGORIES.includes(category)
        ? category
        : "other";

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const ticketResult = await client.query(
            `INSERT INTO support_tickets
                (user_id, subject, category, status, priority)
             VALUES ($1, $2, $3, 'open', 'normal')
             RETURNING id, subject, category, status, created_at`,
            [
                req.user.id,
                subject.trim(),
                selectedCategory
            ]
        );

        const ticket = ticketResult.rows[0];

        await client.query(
            `INSERT INTO support_messages
                (ticket_id, sender_user_id, sender_type, message)
             VALUES ($1, $2, 'user', $3)`,
            [
                ticket.id,
                req.user.id,
                message.trim()
            ]
        );

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Your support request has been submitted.",
            ticket
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Support ticket creation error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to submit your support request."
        });

    } finally {
        client.release();
    }
});

// ======================================
// LIST USER SUPPORT TICKETS
// GET /api/support
// ======================================

router.get("/", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                t.id,
                t.subject,
                t.category,
                t.status,
                t.priority,
                t.created_at,
                t.updated_at,
                (
                    SELECT COUNT(*)
                    FROM support_messages m
                    WHERE m.ticket_id = t.id
                ) AS message_count
             FROM support_tickets t
             WHERE t.user_id = $1
             ORDER BY t.updated_at DESC
             LIMIT 100`,
            [req.user.id]
        );

        return res.json({
            success: true,
            tickets: result.rows
        });

    } catch (error) {
        console.error("Support ticket list error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve support requests."
        });
    }
});

// ======================================
// VIEW ONE TICKET AND ITS MESSAGES
// GET /api/support/:id
// ======================================

router.get("/:id", async (req, res) => {
    try {
        const ticketResult = await pool.query(
            `SELECT
                id,
                subject,
                category,
                status,
                priority,
                created_at,
                updated_at
             FROM support_tickets
             WHERE id = $1
               AND user_id = $2`,
            [req.params.id, req.user.id]
        );

        if (!ticketResult.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Support ticket not found."
            });
        }

        const messagesResult = await pool.query(
            `SELECT
                id,
                sender_type,
                message,
                created_at
             FROM support_messages
             WHERE ticket_id = $1
             ORDER BY created_at ASC`,
            [req.params.id]
        );

        return res.json({
            success: true,
            ticket: ticketResult.rows[0],
            messages: messagesResult.rows
        });

    } catch (error) {
        console.error("Support ticket details error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve support ticket."
        });
    }
});

// ======================================
// SEND MESSAGE TO EXISTING TICKET
// POST /api/support/:id/messages
// ======================================

router.post("/:id/messages", async (req, res) => {
    const { message } = req.body;

    if (
        typeof message !== "string" ||
        !message.trim() ||
        message.trim().length > 5000
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a message of up to 5,000 characters."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const ticketResult = await client.query(
            `SELECT id, status
             FROM support_tickets
             WHERE id = $1
               AND user_id = $2
             FOR UPDATE`,
            [req.params.id, req.user.id]
        );

        if (!ticketResult.rows.length) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Support ticket not found."
            });
        }

        if (ticketResult.rows[0].status === "closed") {
            await client.query("ROLLBACK");

            return res.status(409).json({
                success: false,
                message: "This ticket is closed. Submit a new support request."
            });
        }

        const result = await client.query(
            `INSERT INTO support_messages
                (ticket_id, sender_user_id, sender_type, message)
             VALUES ($1, $2, 'user', $3)
             RETURNING id, message, created_at`,
            [
                req.params.id,
                req.user.id,
                message.trim()
            ]
        );

        await client.query(
            `UPDATE support_tickets
             SET updated_at = NOW(),
                 status = CASE
                     WHEN status = 'resolved' THEN 'open'
                     ELSE status
                 END
             WHERE id = $1`,
            [req.params.id]
        );

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Your message has been sent.",
            reply: result.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Support message error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to send your message."
        });

    } finally {
        client.release();
    }
});

module.exports = router;
      
