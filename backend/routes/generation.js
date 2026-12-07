const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

router.use(requireAuth);

const VIDEO_PRICES = {
    standard: {
        15: 50,
        25: 70,
        30: 100
    },
    conversation: {
        15: 70,
        25: 100,
        30: 120
    }
};

const QUALITY_MULTIPLIERS = {
    "480p": 1,
    "720p": 1.2,
    "1080p": 1.4
};

const SERVICE_PRICES = {
    photo_edit: 15,
    image_generation: 20,
    background_removal: 10,
    photo_to_cartoon: 20,
    talking_photo: 40,
    voice_narration: 20,
    storyboard: 30,
    subtitles: 15,
    poster_design: 25
};

function roundToNearestTen(value) {
    return Math.floor(value / 10 + 0.5) * 10;
}

function calculateGenerationPrice(input) {
    const {
        service_type,
        duration_seconds,
        quality,
        character_count,
        scene_count
    } = input;

    if (!QUALITY_MULTIPLIERS[quality || "480p"]) {
        throw new Error("Unsupported output quality.");
    }

    const qualityMultiplier =
        QUALITY_MULTIPLIERS[quality || "480p"];

    if (service_type === "standard_video" ||
        service_type === "conversation_video") {

        const type =
            service_type === "standard_video"
                ? "standard"
                : "conversation";

        const base = VIDEO_PRICES[type][duration_seconds];

        if (!base) {
            throw new Error("Unsupported video duration.");
        }

        let price = base * qualityMultiplier;

        if (service_type === "conversation_video") {
            const characters = Number(character_count || 2);

            if (
                !Number.isInteger(characters) ||
                characters < 2 ||
                characters > 20
            ) {
                throw new Error("Character count must be between 2 and 20.");
            }

            const extraCharacters = Math.max(0, characters - 2);

            price += base * 0.095 * extraCharacters;
        }

        return roundToNearestTen(price);
    }

    if (service_type === "story_animation") {
        const scenes = Number(scene_count);

        if (
            !Number.isInteger(scenes) ||
            scenes < 1 ||
            scenes > 50
        ) {
            throw new Error("Scene count must be between 1 and 50.");
        }

        return roundToNearestTen(
            scenes * 60 * qualityMultiplier
        );
    }

    if (service_type === "talking_photo") {
        const seconds = Number(duration_seconds);

        if (
            !Number.isInteger(seconds) ||
            seconds < 1 ||
            seconds > 300
        ) {
            throw new Error("Talking photo duration must be between 1 and 300 seconds.");
        }

        return Math.ceil(seconds / 30) * SERVICE_PRICES.talking_photo;
    }

    if (service_type === "voice_narration") {
        const minutes = Number(input.duration_minutes);

        if (
            !Number.isFinite(minutes) ||
            minutes <= 0 ||
            minutes > 60
        ) {
            throw new Error("Voice narration duration must be between 0 and 60 minutes.");
        }

        return Math.ceil(minutes * SERVICE_PRICES.voice_narration);
    }

    if (service_type === "subtitles") {
        const minutes = Number(input.duration_minutes);

        if (
            !Number.isFinite(minutes) ||
            minutes <= 0 ||
            minutes > 300
        ) {
            throw new Error("Subtitle duration must be between 0 and 300 minutes.");
        }

        return Math.ceil(minutes * SERVICE_PRICES.subtitles);
    }

    if (SERVICE_PRICES[service_type]) {
        return SERVICE_PRICES[service_type];
    }

    throw new Error("Unsupported generation service.");
}

// ======================================
// CALCULATE GENERATION PRICE
// POST /api/generation/price
// ======================================

router.post("/price", async (req, res) => {
    try {
        const credits = calculateGenerationPrice(req.body);

        return res.json({
            success: true,
            credits_required: credits,
            currency: "credits",
            note: "Final price is confirmed before generation starts."
        });

    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }
});

// ======================================
// CREATE GENERATION JOB
// POST /api/generation
// ======================================

router.post("/", async (req, res) => {
    const {
        service_type,
        project_id,
        project_data,
        duration_seconds,
        quality,
        character_count,
        scene_count,
        duration_minutes
    } = req.body;

    let creditsRequired;

    try {
        creditsRequired = calculateGenerationPrice({
            service_type,
            duration_seconds,
            quality,
            character_count,
            scene_count,
            duration_minutes
        });
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }

    if (
        !project_data ||
        typeof project_data !== "object" ||
        Array.isArray(project_data)
    ) {
        return res.status(400).json({
            success: false,
            message: "Valid generation project data is required."
        });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        if (project_id) {
            const project = await client.query(
                `SELECT id
                 FROM projects
                 WHERE id = $1 AND user_id = $2
                 FOR UPDATE`,
                [project_id, req.user.id]
            );

            if (!project.rows.length) {
                await client.query("ROLLBACK");

                return res.status(404).json({
                    success: false,
                    message: "Project not found."
                });
            }
        }

        const accountResult = await client.query(
            `SELECT purchased_credits, bonus_credits
             FROM credit_accounts
             WHERE user_id = $1
             FOR UPDATE`,
            [req.user.id]
        );

        if (!accountResult.rows.length) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Credit account not found."
            });
        }

        const account = accountResult.rows[0];

        const purchased = Number(account.purchased_credits);
        const bonus = Number(account.bonus_credits);

        if (purchased + bonus < creditsRequired) {
            await client.query("ROLLBACK");

            return res.status(402).json({
                success: false,
                message: "Insufficient credits.",
                credits_required: creditsRequired,
                credits_available: purchased + bonus
            });
        }

        // Bonus credits are spent before purchased credits.
        const bonusUsed = Math.min(bonus, creditsRequired);
        const purchasedUsed = creditsRequired - bonusUsed;

        await client.query(
            `UPDATE credit_accounts
             SET bonus_credits = bonus_credits - $1,
                 purchased_credits = purchased_credits - $2
             WHERE user_id = $3`,
            [bonusUsed, purchasedUsed, req.user.id]
        );

        const jobResult = await client.query(
            `INSERT INTO generation_jobs
                (user_id, project_id, service_type, provider,
                 job_status, credits_charged)
             VALUES ($1, $2, $3, 'pending_provider',
                     'queued', $4)
             RETURNING id, job_status, credits_charged, created_at`,
            [
                req.user.id,
                project_id || null,
                service_type,
                creditsRequired
            ]
        );

        const job = jobResult.rows[0];

        await client.query(
            `INSERT INTO credit_transactions
                (user_id, transaction_type, purchased_change,
                 bonus_change, description, reference_id, idempotency_key)
             VALUES ($1, 'generation_charge', $2, $3, $4, $5, $6)`,
            [
                req.user.id,
                -purchasedUsed,
                -bonusUsed,
                "Generation job credit charge",
                job.id,
                `generation-charge-${job.id}`
            ]
        );

        await client.query("COMMIT");

        return res.status(202).json({
            success: true,
            message: "Generation job has been queued.",
            job,
            credits: {
                charged: creditsRequired,
                bonus_used: bonusUsed,
                purchased_used: purchasedUsed,
                remaining: purchased + bonus - creditsRequired
            },
            provider_status: "Not connected yet"
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Generation creation error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to create generation job."
        });

    } finally {
        client.release();
    }
});

// ======================================
// LIST MY GENERATION JOBS
// GET /api/generation
// ======================================

router.get("/", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                project_id,
                service_type,
                job_status,
                credits_charged,
                output_location,
                error_message,
                created_at,
                completed_at
             FROM generation_jobs
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 50`,
            [req.user.id]
        );

        return res.json({
            success: true,
            jobs: result.rows
        });

    } catch (error) {
        console.error("Generation list error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve generation jobs."
        });
    }
});

// ======================================
// GET ONE GENERATION JOB
// GET /api/generation/:id
// ======================================

router.get("/:id", async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                project_id,
                service_type,
                job_status,
                credits_charged,
                output_location,
                error_message,
                created_at,
                completed_at
             FROM generation_jobs
             WHERE id = $1 AND user_id = $2
             LIMIT 1`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Generation job not found."
            });
        }

        return res.json({
            success: true,
            job: result.rows[0]
        });

    } catch (error) {
        console.error("Generation status error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve generation status."
        });
    }
});

module.exports = router;
  
