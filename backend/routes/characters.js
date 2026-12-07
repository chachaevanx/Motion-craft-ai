const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

const MAX_CHARACTERS = 100;

function validText(value, maxLength) {
    return (
        typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= maxLength
    );
}

function validObject(value) {
    return (
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value)
    );
}

// ======================================
// LIST MY CHARACTERS
// GET /api/characters
// ======================================

router.get("/", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                character_name,
                description,
                appearance,
                clothing,
                voice_settings,
                reference_image_key,
                created_at,
                updated_at
             FROM characters
             WHERE user_id = $1
               AND deleted_at IS NULL
             ORDER BY updated_at DESC`,
            [req.user.id]
        );

        return res.json({
            success: true,
            characters: result.rows
        });

    } catch (error) {
        console.error("Character list error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve your characters."
        });
    }
});

// ======================================
// CREATE CHARACTER
// POST /api/characters
// ======================================

router.post("/", async (req, res) => {
    const {
        character_name,
        description = "",
        appearance = {},
        clothing = {},
        voice_settings = {},
        reference_image_key = null
    } = req.body;

    if (!validText(character_name, 100)) {
        return res.status(400).json({
            success: false,
            message: "Enter a character name of up to 100 characters."
        });
    }

    if (
        typeof description !== "string" ||
        description.length > 3000
    ) {
        return res.status(400).json({
            success: false,
            message: "Character description is too long."
        });
    }

    if (
        !validObject(appearance) ||
        !validObject(clothing) ||
        !validObject(voice_settings)
    ) {
        return res.status(400).json({
            success: false,
            message: "Appearance, clothing and voice settings must be objects."
        });
    }

    if (
        reference_image_key !== null &&
        (
            typeof reference_image_key !== "string" ||
            !/^[a-zA-Z0-9/_-]{1,500}$/.test(reference_image_key)
        )
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid reference image."
        });
    }

    try {
        const countResult = await pool.query(
            `SELECT COUNT(*) AS total
             FROM characters
             WHERE user_id = $1
               AND deleted_at IS NULL`,
            [req.user.id]
        );

        if (Number(countResult.rows[0].total) >= MAX_CHARACTERS) {
            return res.status(409).json({
                success: false,
                message: "You have reached the 100-character limit."
            });
        }

        const result = await pool.query(
            `INSERT INTO characters
                (
                    user_id,
                    character_name,
                    description,
                    appearance,
                    clothing,
                    voice_settings,
                    reference_image_key
                )
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [
                req.user.id,
                character_name.trim(),
                description.trim(),
                JSON.stringify(appearance),
                JSON.stringify(clothing),
                JSON.stringify(voice_settings),
                reference_image_key
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Character saved successfully.",
            character: result.rows[0]
        });

    } catch (error) {
        console.error("Character creation error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to save character."
        });
    }
});

// ======================================
// UPDATE CHARACTER
// PATCH /api/characters/:id
// ======================================

router.patch("/:id", async (req, res) => {
    const allowedFields = {
        character_name: "character_name",
        description: "description",
        appearance: "appearance",
        clothing: "clothing",
        voice_settings: "voice_settings",
        reference_image_key: "reference_image_key"
    };

    const updates = [];
    const values = [];
    let index = 1;

    for (const [field, column] of Object.entries(allowedFields)) {
        if (!Object.prototype.hasOwnProperty.call(req.body, field)) {
            continue;
        }

        const value = req.body[field];

        if (field === "character_name" && !validText(value, 100)) {
            return res.status(400).json({
                success: false,
                message: "Invalid character name."
            });
        }

        if (
            field === "description" &&
            (
                typeof value !== "string" ||
                value.length > 3000
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid character description."
            });
        }

        if (
            ["appearance", "clothing", "voice_settings"].includes(field) &&
            !validObject(value)
        ) {
            return res.status(400).json({
                success: false,
                message: `${field} must be an object.`
            });
        }

        if (
            field === "reference_image_key" &&
            value !== null &&
            (
                typeof value !== "string" ||
                !/^[a-zA-Z0-9/_-]{1,500}$/.test(value)
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid reference image."
            });
        }

        values.push(
            ["appearance", "clothing", "voice_settings"].includes(field)
                ? JSON.stringify(value)
                : typeof value === "string" ? value.trim() : value
        );

        updates.push(`${column} = $${index}`);
        index++;
    }

    if (!updates.length) {
        return res.status(400).json({
            success: false,
            message: "No valid changes were provided."
        });
    }

    updates.push("updated_at = NOW()");

    values.push(req.params.id, req.user.id);

    try {
        const result = await pool.query(
            `UPDATE characters
             SET ${updates.join(", ")}
             WHERE id = $${index}
               AND user_id = $${index + 1}
               AND deleted_at IS NULL
             RETURNING *`,
            values
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Character not found."
            });
        }

        return res.json({
            success: true,
            message: "Character updated successfully.",
            character: result.rows[0]
        });

    } catch (error) {
        console.error("Character update error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to update character."
        });
    }
});

// ======================================
// DELETE CHARACTER
// DELETE /api/characters/:id
// ======================================

router.delete("/:id", async (req, res) => {
    try {
        const result = await pool.query(
            `UPDATE characters
             SET deleted_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1
               AND user_id = $2
               AND deleted_at IS NULL
             RETURNING id`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Character not found."
            });
        }

        return res.json({
            success: true,
            message: "Character deleted successfully."
        });

    } catch (error) {
        console.error("Character deletion error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to delete character."
        });
    }
});

module.exports = router;
          
