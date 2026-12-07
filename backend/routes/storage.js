'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/database');

const router = express.Router();

router.use(requireAuth);

// ==========================================
// STORAGE SETTINGS
// ==========================================

const STORAGE_LIMIT_BYTES = 500 * 1024 * 1024;

// ==========================================
// GET STORAGE USAGE
// GET /api/storage/usage
// ==========================================

router.get('/usage', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
          COALESCE(SUM(file_size_bytes), 0)::BIGINT AS used_bytes,
          COUNT(*)::INTEGER AS file_count
       FROM user_files
       WHERE user_id = $1
         AND deleted_at IS NULL`,
      [req.user.id]
    );

    const usedBytes = Number(result.rows[0].used_bytes);
    const remainingBytes = Math.max(
      0,
      STORAGE_LIMIT_BYTES - usedBytes
    );

    return res.json({
      success: true,
      storage: {
        limit_bytes: STORAGE_LIMIT_BYTES,
        used_bytes: usedBytes,
        remaining_bytes: remainingBytes,
        limit_mb: 500,
        used_mb: Number(
          (usedBytes / (1024 * 1024)).toFixed(2)
        ),
        remaining_mb: Number(
          (remainingBytes / (1024 * 1024)).toFixed(2)
        ),
        file_count: result.rows[0].file_count
      }
    });

  } catch (error) {
    console.error('Storage usage error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve storage usage.'
    });
  }
});

// ==========================================
// REGISTER UPLOADED FILE
// POST /api/storage/register
//
// DISABLED UNTIL REAL STORAGE PROVIDER
// VERIFICATION IS IMPLEMENTED.
// ==========================================

router.post('/register', async (req, res) => {
  return res.status(503).json({
    success: false,
    message: 'File registration is not available yet.',
    explanation:
      'A cloud storage provider must first verify the uploaded file. Client-submitted file details cannot be trusted.',
    storage_limit_mb: 500
  });
});

// ==========================================
// LIST MY FILES
// GET /api/storage/files
// ==========================================

router.get('/files', async (req, res) => {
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
       LIMIT 200`,
      [req.user.id]
    );

    return res.json({
      success: true,
      files: result.rows
    });

  } catch (error) {
    console.error('Storage files error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve your files.'
    });
  }
});

// ==========================================
// DELETE FILE RECORD
// DELETE /api/storage/:id
//
// This removes the database record from the
// active list. It does not yet delete the
// physical cloud object.
// ==========================================

router.delete('/:id', async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `UPDATE user_files
       SET deleted_at = NOW()
       WHERE id = $1
         AND user_id = $2
         AND deleted_at IS NULL
       RETURNING id, original_name, file_size_bytes`,
      [req.params.id, req.user.id]
    );

    if (!result.rows.length) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        success: false,
        message: 'File not found.'
      });
    }

    await client.query('COMMIT');

    return res.json({
      success: true,
      message: 'File record removed from your active storage list.',
      file: result.rows[0],
      physical_file_deleted: false,
      note: 'Physical cloud-file deletion will be enabled after storage provider integration.'
    });

  } catch (error) {
    await client.query('ROLLBACK');

    console.error('Storage deletion error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to delete the file record.'
    });

  } finally {
    client.release();
  }
});

// ==========================================
// UNKNOWN STORAGE ENDPOINT
// ==========================================

router.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Storage endpoint not found.'
  });
});

module.exports = router;
        
