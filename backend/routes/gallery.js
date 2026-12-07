'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/database');

const router = express.Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ==========================================
// PUBLIC GALLERY
// GET /api/gallery
// ==========================================

router.get('/', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(
      50,
      Math.max(1, Number(req.query.limit) || 20)
    );
    const offset = (page - 1) * limit;

    const result = await pool.query(
      `SELECT
          p.id,
          p.title,
          p.description,
          p.project_type,
          p.project_data,
          p.created_at,
          u.full_name AS creator_name
       FROM projects p
       JOIN users u ON u.id = p.user_id
       WHERE p.visibility = 'public'
         AND p.project_status = 'completed'
         AND u.account_status = 'active'
       ORDER BY p.created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    return res.json({
      success: true,
      projects: result.rows,
      pagination: {
        page,
        limit,
        returned: result.rows.length
      }
    });

  } catch (error) {
    console.error('Gallery listing error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to load the public gallery.'
    });
  }
});

// ==========================================
// MY CREATIONS
// GET /api/gallery/my-creations
//
// Keep this route BEFORE /:id.
// ==========================================

router.get('/my-creations', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
          id,
          title,
          description,
          project_type,
          visibility,
          project_status,
          created_at,
          updated_at
       FROM projects
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 200`,
      [req.user.id]
    );

    return res.json({
      success: true,
      projects: result.rows
    });

  } catch (error) {
    console.error('My creations error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve your creations.'
    });
  }
});

// ==========================================
// CHANGE PROJECT VISIBILITY
// PATCH /api/gallery/:id/visibility
// ==========================================

router.patch('/:id/visibility', requireAuth, async (req, res) => {
  try {
    const { visibility } = req.body;

    if (!UUID_PATTERN.test(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid project ID.'
      });
    }

    if (!['private', 'unlisted', 'public'].includes(visibility)) {
      return res.status(400).json({
        success: false,
        message: 'Visibility must be private, unlisted, or public.'
      });
    }

    // Publishing is allowed only for completed projects.
    // The condition is part of the UPDATE itself, so an
    // unfinished project cannot accidentally become public.

    const result = await pool.query(
      `UPDATE projects
       SET visibility = $1,
           updated_at = NOW()
       WHERE id = $2
         AND user_id = $3
         AND (
           $1 = 'private'
           OR project_status = 'completed'
         )
       RETURNING
          id,
          title,
          visibility,
          project_status,
          updated_at`,
      [visibility, req.params.id, req.user.id]
    );

    if (!result.rows.length) {
      const existing = await pool.query(
        `SELECT id, project_status
         FROM projects
         WHERE id = $1 AND user_id = $2
         LIMIT 1`,
        [req.params.id, req.user.id]
      );

      if (!existing.rows.length) {
        return res.status(404).json({
          success: false,
          message: 'Project not found.'
        });
      }

      return res.status(409).json({
        success: false,
        message: 'Only completed projects can be published or shared.',
        project_status: existing.rows[0].project_status
      });
    }

    return res.json({
      success: true,
      message: 'Project visibility updated.',
      project: result.rows[0]
    });

  } catch (error) {
    console.error('Gallery visibility error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to update project visibility.'
    });
  }
});

// ==========================================
// VIEW PUBLIC OR UNLISTED PROJECT
// GET /api/gallery/:id
// ==========================================

router.get('/:id', async (req, res) => {
  try {
    if (!UUID_PATTERN.test(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid project ID.'
      });
    }

    const result = await pool.query(
      `SELECT
          p.id,
          p.title,
          p.description,
          p.project_type,
          p.project_data,
          p.visibility,
          p.project_status,
          p.created_at,
          u.full_name AS creator_name
       FROM projects p
       JOIN users u ON u.id = p.user_id
       WHERE p.id = $1
         AND p.visibility IN ('public', 'unlisted')
         AND p.project_status = 'completed'
         AND u.account_status = 'active'
       LIMIT 1`,
      [req.params.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Published project not found.'
      });
    }

    return res.json({
      success: true,
      project: result.rows[0]
    });

  } catch (error) {
    console.error('Gallery project error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve this project.'
    });
  }
});

// ==========================================
// UNKNOWN GALLERY ENDPOINT
// ==========================================

router.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: 'Gallery endpoint not found.'
  });
});

module.exports = router;
