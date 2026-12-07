const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

const ALLOWED_FORMATS = [
    "mp4",
    "mov",
    "jpg",
    "jpeg",
    "png",
    "mp3",
    "wav",
    "srt",
    "pdf"
];

const ALLOWED_QUALITIES = [
    "480p",
    "720p",
    "1080p",
    "original",
    "not_applicable"
];

const ALLOWED_TYPES = [
    "video",
    "image",
    "audio",
    "subtitle",
    "document",
    "other"
];

function validStorageKey(value) {
    return (
        typeof value === "string" &&
        /^[a-zA-Z0-9/_-]{1,500}$/.test(value)
    );
}

// ======================================
// LIST DOWNLOAD HISTORY
// GET /api/exports
// ======================================

router.get("/", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                project_id,
                export_name,
                export_type,
                file_format,
                quality,
                file_size_bytes,
                created_at
             FROM user_exports
             WHERE user_id = $1
               AND deleted_at IS NULL
             ORDER BY created_at DESC
             LIMIT 100`,
            [req.user.id]
        );

        return res.json({
            success: true,
            exports: result.rows
        });

    } catch (error) {
        console.error("Export history error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve download history."
        });
    }
});

// ======================================
// REGISTER COMPLETED EXPORT
// POST /api/exports
// ======================================

router.post("/", async (req, res) => {
    const {
        project_id = null,
        export_name,
        export_type,
        file_format,
        quality = "not_applicable",
        file_size_bytes,
        storage_key
    } = req.body;

    if (
        typeof export_name !== "string" ||
        !export_name.trim() ||
        export_name.length > 255
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid export name."
        });
    }

    if (!ALLOWED_TYPES.includes(export_type)) {
        return res.status(400).json({
            success: false,
            message: "Invalid export type."
        });
    }

    if (!ALLOWED_FORMATS.includes(file_format)) {
        return res.status(400).json({
            success: false,
            message: "Unsupported file format."
        });
    }

    if (!ALLOWED_QUALITIES.includes(quality)) {
        return res.status(400).json({
            success: false,
            message: "Invalid export quality."
        });
    }

    if (
        !Number.isSafeInteger(file_size_bytes) ||
        file_size_bytes <= 0 ||
        file_size_bytes > 1024 * 1024 * 1024
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid export file size."
        });
    }

    if (!validStorageKey(storage_key)) {
        return res.status(400).json({
            success: false,
            message: "Invalid export storage reference."
        });
    }

    try {
        if (project_id !== null) {
            const projectResult = await pool.query(
                `SELECT id
                 FROM projects
                 WHERE id = $1
                   AND user_id = $2`,
                [project_id, req.user.id]
            );

            if (!projectResult.rows.length) {
                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }
        }

        const result = await pool.query(
            `INSERT INTO user_exports
                (
                    user_id,
                    project_id,
                    export_name,
                    export_type,
                    file_format,
                    quality,
                    file_size_bytes,
                    storage_key
                )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING
                id,
                export_name,
                export_type,
                file_format,
                quality,
                file_size_bytes,
                created_at`,
            [
                req.user.id,
                project_id,
                export_name.trim(),
                export_type,
                file_format,
                quality,
                file_size_bytes,
                storage_key
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Export record created.",
            export: result.rows[0]
        });

    } catch (error) {
        console.error("Export registration error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to register export."
        });
    }
});

// ======================================
// DELETE EXPORT RECORD
// DELETE /api/exports/:id
// ======================================

router.delete("/:id", async (req, res) => {
    try {
        const result = await pool.query(
            `UPDATE user_exports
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
                message: "Export record not found."
            });
        }

        return res.json({
            success: true,
            message: "Export record removed."
        });

    } catch (error) {
        console.error("Export deletion error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to remove export."
        });
    }
});

module.exports = router;
      
