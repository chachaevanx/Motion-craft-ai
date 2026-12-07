'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/database');

const router = express.Router();

router.use(requireAuth);

// ==========================================
// CONFIRMED MOTIONCRAFT AI PRICING
// ==========================================

const VIDEO_PRICES = {
  standard_video: {
    15: 50,
    25: 70,
    30: 100
  },
  conversation_video: {
    15: 70,
    25: 100,
    30: 120
  }
};

const QUALITY_MULTIPLIERS = {
  '480p': 1,
  '720p': 1.2,
  '1080p': 1.4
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

// ==========================================
// PRICE CALCULATOR
// ==========================================

function calculateGenerationPrice(input) {
  const {
    service_type,
    duration_seconds,
    quality = '480p',
    character_count,
    scene_count,
    duration_minutes
  } = input;

  if (!QUALITY_MULTIPLIERS[quality]) {
    throw new Error('Unsupported output quality.');
  }

  const multiplier = QUALITY_MULTIPLIERS[quality];

  // Standard and conversation videos
  if (VIDEO_PRICES[service_type]) {
    const duration = Number(duration_seconds);
    const base = VIDEO_PRICES[service_type][duration];

    if (!base) {
      throw new Error('Unsupported video duration.');
    }

    let price = base * multiplier;

    // Only conversation videos have character surcharges.
    if (service_type === 'conversation_video') {
      const characters = Number(character_count || 2);

      if (
        !Number.isInteger(characters) ||
        characters < 2 ||
        characters > 20
      ) {
        throw new Error(
          'Character count must be between 2 and 20.'
        );
      }

      const extraCharacters = Math.max(0, characters - 2);

      price += base * 0.095 * extraCharacters;

      // Round only the final conversation-video price.
      return roundToNearestTen(price);
    }

    // Standard video prices remain exact.
    return price;
  }

  // Story animation: 60 credits per scene.
  if (service_type === 'story_animation') {
    const scenes = Number(scene_count);

    if (
      !Number.isInteger(scenes) ||
      scenes < 1 ||
      scenes > 50
    ) {
      throw new Error('Scene count must be between 1 and 50.');
    }

    return scenes * 60 * multiplier;
  }

  // Talking photos: 40 credits per 30 seconds.
  if (service_type === 'talking_photo') {
    const seconds = Number(duration_seconds);

    if (
      !Number.isInteger(seconds) ||
      seconds < 1 ||
      seconds > 300
    ) {
      throw new Error(
        'Talking photo duration must be between 1 and 300 seconds.'
      );
    }

    return Math.ceil(seconds / 30) * SERVICE_PRICES.talking_photo;
  }

  // Voice narration: 20 credits per minute.
  if (service_type === 'voice_narration') {
    const minutes = Number(duration_minutes);

    if (
      !Number.isFinite(minutes) ||
      minutes <= 0 ||
      minutes > 60
    ) {
      throw new Error(
        'Voice narration duration must be between 0 and 60 minutes.'
      );
    }

    return Math.ceil(minutes * SERVICE_PRICES.voice_narration);
  }

  // Subtitles: 15 credits per minute.
  if (service_type === 'subtitles') {
    const minutes = Number(duration_minutes);

    if (
      !Number.isFinite(minutes) ||
      minutes <= 0 ||
      minutes > 300
    ) {
      throw new Error(
        'Subtitle duration must be between 0 and 300 minutes.'
      );
    }

    return Math.ceil(minutes * SERVICE_PRICES.subtitles);
  }

  // Fixed-price services.
  if (SERVICE_PRICES[service_type]) {
    return SERVICE_PRICES[service_type];
  }

  throw new Error('Unsupported generation service.');
}

// ==========================================
// CALCULATE PRICE
// POST /api/generation/price
// ==========================================

router.post('/price', (req, res) => {
  try {
    const credits = calculateGenerationPrice(req.body);

    return res.json({
      success: true,
      credits_required: credits,
      currency: 'credits',
      note: 'This is the estimated price. No credits have been deducted.'
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
});

// ==========================================
// START GENERATION
// POST /api/generation
// ==========================================

router.post('/', async (req, res) => {
  try {
    const creditsRequired = calculateGenerationPrice(req.body);

    if (
      !req.body.project_data ||
      typeof req.body.project_data !== 'object' ||
      Array.isArray(req.body.project_data)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid generation project data is required.'
      });
    }

    // SAFETY:
    // No AI provider is connected yet.
    // Do not create a fake queued job.
    // Do not deduct or reserve credits.
    // Enable this endpoint only after a real provider
    // integration can confirm that a job was accepted.

    return res.status(503).json({
      success: false,
      generation_available: false,
      message: 'AI generation provider is not connected yet.',
      credits_required: creditsRequired,
      credits_deducted: 0,
      credits_reserved: 0,
      next_step: 'Connect and test an AI generation provider before enabling generation.'
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
});

// ==========================================
// LIST MY GENERATION JOBS
// GET /api/generation
// ==========================================

router.get('/', async (req, res) => {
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
          started_at,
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
    console.error('Generation list error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve generation jobs.'
    });
  }
});

// ==========================================
// GET ONE GENERATION JOB
// GET /api/generation/:id
// ==========================================

router.get('/:id', async (req, res) => {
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
          started_at,
          completed_at
       FROM generation_jobs
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [req.params.id, req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Generation job not found.'
      });
    }

    return res.json({
      success: true,
      job: result.rows[0]
    });

  } catch (error) {
    console.error('Generation status error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve generation status.'
    });
  }
});

module.exports = router;
        
