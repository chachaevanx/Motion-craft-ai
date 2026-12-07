const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

// ======================================
// BROWSE PUBLIC GALLERY
// GET /api/gallery
// ======================================

router.get("/", async (req, res) => {
    try {
        const limit = Math.min(
            Math.max(parseInt(req.query.limit, 10) || 20, 1),
            50
        );

        const offset = Math.max(
            parseInt(req.query.offset, 10) || 0,
            0
        );

        const result = await pool.query(
            `SELECT
                p.id,
                p.title,
                p.project_type,
                p.description,
                p.created_at,
                p.updated_at,
                u.full_name AS creator_name
             FROM projects p
             JOIN users u ON u.id = p.user_id
             WHERE p.visibility = 'public'
               AND p.project_status = 'completed'
               AND u.account_status = 'active'
             ORDER BY p.updated_at DESC
             LIMIT $1 OFFSET $2`,
            [limit, offset]
        );

        return res.json({
            success: true,
            projects: result.rows,
            pagination: {
                limit,
                offset,
                returned: result.rows.length
            }
        });

    } catch (error) {
        console.error("Gallery retrieval error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to load the community gallery."
        });
    }
});

// ======================================
// VIEW A PUBLIC PROJECT
// GET /api/gallery/:id
// ======================================

router.get("/:id", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                p.id,
                p.title,
                p.project_type,
                p.description,
                p.project_data,
                p.created_at,
                p.updated_at,
                u.full_name AS creator_name
             FROM projects p
             JOIN users u ON u.id = p.user_id
             WHERE p.id = $1
               AND p.visibility = 'public'
               AND p.project_status = 'completed'
               AND u.account_status = 'active'`,
            [req.params.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "This creation is unavailable or not publicly shared."
            });
        }

        return res.json({
            success: true,
            project: result.rows[0]
        });

    } catch (error) {
        console.error("Gallery project error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve this creation."
        });
    }
});

// ======================================
// CHANGE PROJECT VISIBILITY
// PATCH /api/gallery/:id/visibility
// ======================================

router.patch("/:id/visibility", async (req, res) => {
    const { visibility } = req.body;

    const allowedVisibility = [
        "private",
        "unlisted",
        "public"
    ];

    if (!allowedVisibility.includes(visibility)) {
        return res.status(400).json({
            success: false,
            message: "Choose private, unlisted or public visibility."
        });
    }

    try {
        const result = await pool.query(
            `UPDATE projects
             SET visibility = $1,
                 updated_at = NOW()
             WHERE id = $2
               AND user_id = $3
             RETURNING id, title, visibility, project_status`,
            [visibility, req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Project not found in your account."
            });
        }

        const project = result.rows[0];

        if (
            visibility === "public" &&
            project.project_status !== "completed"
        ) {
            return res.status(409).json({
                success: false,
                message: "Only completed projects can be published."
            });
        }

        return res.json({
            success: true,
            message: `Project visibility changed to ${visibility}.`,
            project
        });

    } catch (error) {
        console.error("Visibility update error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update project visibility."
        });
    }
});

// ======================================
// VIEW MY SHARED PROJECTS
// GET /api/gallery/my-creations
// ======================================

router.get("/my-creations", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                title,
                project_type,
                description,
                visibility,
                project_status,
                created_at,
                updated_at
             FROM projects
             WHERE user_id = $1
               AND visibility IN ('public', 'unlisted')
             ORDER BY updated_at DESC`,
            [req.user.id]
        );

        return res.json({
            success: true,
            projects: result.rows
        });

    } catch (error) {
        console.error("My gallery creations error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve your shared creations."
        });
    }
});

module.exports = router;
