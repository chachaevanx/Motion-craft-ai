const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

const FREE_STORAGE_MB = 500;
const FREE_STORAGE_BYTES = FREE_STORAGE_MB * 1024 * 1024;

// ======================================
// GET STORAGE SUMMARY
// GET /api/storage
// ======================================

router.get("/", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                COUNT(*) AS file_count,
                COALESCE(SUM(file_size_bytes), 0) AS used_bytes
             FROM user_files
             WHERE user_id = $1
               AND deleted_at IS NULL`,
            [req.user.id]
        );

        const usedBytes = Number(result.rows[0].used_bytes);
        const remainingBytes = Math.max(
            0,
            FREE_STORAGE_BYTES - usedBytes
        );

        return res.json({
            success: true,
            storage: {
                allowance_mb: FREE_STORAGE_MB,
                used_bytes: usedBytes,
                used_mb: Number(
                    (usedBytes / (1024 * 1024)).toFixed(2)
                ),
                remaining_bytes: remainingBytes,
                remaining_mb: Number(
                    (remainingBytes / (1024 * 1024)).toFixed(2)
                ),
                usage_percentage: Number(
                    ((usedBytes / FREE_STORAGE_BYTES) * 100).toFixed(2)
                ),
                file_count: Number(result.rows[0].file_count)
            }
        });

    } catch (error) {
        console.error("Storage summary error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve storage information."
        });
    }
});

// ======================================
// LIST USER FILES
// GET /api/storage/files
// ======================================

router.get("/files", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                original_name,
                mime_type,
                file_size_bytes,
                created_at
             FROM user_files
             WHERE user_id = $1
               AND deleted_at IS NULL
             ORDER BY created_at DESC
             LIMIT 100`,
            [req.user.id]
        );

        return res.json({
            success: true,
            files: result.rows
        });

    } catch (error) {
        console.error("Storage files error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve stored files."
        });
    }
});

// ======================================
// REGISTER AN UPLOADED FILE
// POST /api/storage/register
// ======================================

router.post("/register", async (req, res) => {
    const {
        original_name,
        mime_type,
        file_size_bytes,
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

    if (
        !Number.isSafeInteger(file_size_bytes) ||
        file_size_bytes <= 0
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid file size."
        });
    }

    if (
        typeof storage_key !== "string" ||
        !/^[a-zA-Z0-9/_-]{1,500}$/.test(storage_key)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid storage reference."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const usageResult = await client.query(
            `SELECT COALESCE(SUM(file_size_bytes), 0) AS used_bytes
             FROM user_files
             WHERE user_id = $1
               AND deleted_at IS NULL
             FOR UPDATE`,
            [req.user.id]
        );

        const usedBytes = Number(
            usageResult.rows[0].used_bytes
        );

        if (usedBytes + file_size_bytes > FREE_STORAGE_BYTES) {
            await client.query("ROLLBACK");

            return res.status(413).json({
                success: false,
                message: "Your 500 MB storage allowance would be exceeded.",
                remaining_bytes: Math.max(
                    0,
                    FREE_STORAGE_BYTES - usedBytes
                )
            });
        }

        const result = await client.query(
            `INSERT INTO user_files
                (user_id, original_name, mime_type,
                 file_size_bytes, storage_key)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, original_name, file_size_bytes, created_at`,
            [
                req.user.id,
                original_name.trim(),
                mime_type,
                file_size_bytes,
                storage_key
            ]
        );

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "File record created.",
            file: result.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("File registration error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to register uploaded file."
        });

    } finally {
        client.release();
    }
});

// ======================================
// DELETE A FILE RECORD
// DELETE /api/storage/files/:id
// ======================================

router.delete("/files/:id", async (req, res) => {
    try {
        const result = await pool.query(
            `UPDATE user_files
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
                message: "File not found."
            });
        }

        return res.json({
            success: true,
            message: "File record deleted."
        });

    } catch (error) {
        console.error("File deletion error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to delete file."
        });
    }
});

module.exports = router;
           
