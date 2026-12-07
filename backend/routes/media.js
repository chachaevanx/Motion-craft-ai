const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

const ALLOWED_CATEGORIES = [
    "photo",
    "audio",
    "video",
    "document",
    "other"
];

const MAX_FILE_SIZE = 100 * 1024 * 1024;

function validStorageKey(value) {
    return (
        typeof value === "string" &&
        /^[a-zA-Z0-9/_-]{1,500}$/.test(value)
    );
}

// ======================================
// LIST USER MEDIA
// GET /api/media
// ======================================

router.get("/", async (req, res) => {
    try {
        const category = req.query.category;

        const values = [req.user.id];
        let categoryFilter = "";

        if (category) {
            if (!ALLOWED_CATEGORIES.includes(category)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid media category."
                });
            }

            values.push(category);
            categoryFilter = "AND media_category = $2";
        }

        const result = await pool.query(
            `SELECT
                id,
                original_name,
                mime_type,
                media_category,
                file_size_bytes,
                description,
                storage_key,
                created_at
             FROM user_media
             WHERE user_id = $1
               AND deleted_at IS NULL
               ${categoryFilter}
             ORDER BY created_at DESC
             LIMIT 100`,
            values
        );

        return res.json({
            success: true,
            media: result.rows
        });

    } catch (error) {
        console.error("Media retrieval error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve your media."
        });
    }
});

// ======================================
// REGISTER UPLOADED MEDIA
// POST /api/media
// ======================================

router.post("/", async (req, res) => {
    const {
        original_name,
        mime_type,
        media_category,
        file_size_bytes,
        description = "",
        storage_key
    } = req.body;

    if (
        typeof original_name !== "string" ||
        !original_name.trim() ||
        original_name.length > 255
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid file name."
        });
    }

    if (
        typeof mime_type !== "string" ||
        mime_type.length > 150
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid MIME type."
        });
    }

    if (!ALLOWED_CATEGORIES.includes(media_category)) {
        return res.status(400).json({
            success: false,
            message: "Choose a valid media category."
        });
    }

    if (
        !Number.isSafeInteger(file_size_bytes) ||
        file_size_bytes <= 0 ||
        file_size_bytes > MAX_FILE_SIZE
    ) {
        return res.status(400).json({
            success: false,
            message: "File size must be between 1 byte and 100 MB."
        });
    }

    if (
        typeof description !== "string" ||
        description.length > 1000
    ) {
        return res.status(400).json({
            success: false,
            message: "Description must not exceed 1,000 characters."
        });
    }

    if (!validStorageKey(storage_key)) {
        return res.status(400).json({
            success: false,
            message: "Invalid storage reference."
        });
    }

    try {
        const result = await pool.query(
            `INSERT INTO user_media
                (
                    user_id,
                    original_name,
                    mime_type,
                    media_category,
                    file_size_bytes,
                    description,
                    storage_key
                )
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING
                id,
                original_name,
                media_category,
                file_size_bytes,
                created_at`,
            [
                req.user.id,
                original_name.trim(),
                mime_type,
                media_category,
                file_size_bytes,
                description.trim(),
                storage_key
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Media record saved.",
            media: result.rows[0]
        });

    } catch (error) {
        console.error("Media registration error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to save media record."
        });
    }
});

// ======================================
// UPDATE MEDIA DESCRIPTION
// PATCH /api/media/:id
// ======================================

router.patch("/:id", async (req, res) => {
    const { description } = req.body;

    if (
        typeof description !== "string" ||
        description.length > 1000
    ) {
        return res.status(400).json({
            success: false,
            message: "Description must not exceed 1,000 characters."
        });
    }

    try {
        const result = await pool.query(
            `UPDATE user_media
             SET description = $1
             WHERE id = $2
               AND user_id = $3
               AND deleted_at IS NULL
             RETURNING id, description`,
            [
                description.trim(),
                req.params.id,
                req.user.id
            ]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Media record not found."
            });
        }

        return res.json({
            success: true,
            media: result.rows[0]
        });

    } catch (error) {
        console.error("Media update error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update media."
        });
    }
});

// ======================================
// DELETE MEDIA RECORD
// DELETE /api/media/:id
// ======================================

router.delete("/:id", async (req, res) => {
    try {
        const result = await pool.query(
            `UPDATE user_media
             SET deleted_at = NOW()
             WHERE id = $1
               AND user_id = $2
               AND deleted_at IS NULL
             RETURNING id`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Media record not found."
            });
        }

        return res.json({
            success: true,
            message: "Media record deleted."
        });

    } catch (error) {
        console.error("Media deletion error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to delete media."
        });
    }
});

module.exports = router;
  
