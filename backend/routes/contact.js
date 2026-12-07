const express = require("express");
const rateLimit = require("express-rate-limit");
const { pool } = require("../config/database");

const router = express.Router();

const contactLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many enquiries. Please try again later."
    }
});

router.use(contactLimiter);

const VALID_CATEGORIES = [
    "general",
    "technical",
    "payments",
    "account",
    "partnership",
    "complaint",
    "feedback"
];

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// ======================================
// SUBMIT CONTACT ENQUIRY
// POST /api/contact
// ======================================

router.post("/", async (req, res) => {
    const {
        full_name,
        email,
        category,
        subject,
        message
    } = req.body;

    if (
        typeof full_name !== "string" ||
        full_name.trim().length < 2 ||
        full_name.trim().length > 120
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid name."
        });
    }

    if (
        typeof email !== "string" ||
        email.length > 254 ||
        !isValidEmail(email.trim())
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid email address."
        });
    }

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
        message.trim().length < 10 ||
        message.trim().length > 5000
    ) {
        return res.status(400).json({
            success: false,
            message: "Your message must contain 10–5,000 characters."
        });
    }

    const selectedCategory = VALID_CATEGORIES.includes(category)
        ? category
        : "general";

    try {
        const result = await pool.query(
            `INSERT INTO contact_messages
                (full_name, email, category, subject, message)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, full_name, category, subject, created_at`,
            [
                full_name.trim(),
                email.trim().toLowerCase(),
                selectedCategory,
                subject.trim(),
                message.trim()
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Your enquiry has been received.",
            enquiry: result.rows[0]
        });

    } catch (error) {
        console.error("Contact submission error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to submit your enquiry. Please try again."
        });
    }
});

module.exports = router;
      
