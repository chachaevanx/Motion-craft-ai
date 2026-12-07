'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/database');

const router = express.Router();

router.use(requireAuth);

const allowedVisibility = ['private', 'unlisted', 'public'];

function isValidProjectData(value) {
    return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value)
    );
}

function validId(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        String(value || '')
    );
}

// ======================================
// CREATE PROJECT
// POST /api/projects
// ======================================

router.post('/', async (req, res) => {
    const title =
        typeof req.body.title === 'string'
            ? req.body.title.trim()
            : '';

    const projectType =
        typeof req.body.project_type === 'string'
            ? req.body.project_type.trim()
            : '';

    const description =
        typeof req.body.description === 'string'
            ? req.body.description.trim()
            : '';

    const projectData =
        req.body.project_data === undefined
            ? {}
            : req.body.project_data;

    const visibility =
        req.body.visibility === undefined
            ? 'private'
            : req.body.visibility;

    if (!title || title.length > 200) {
        return res.status(400).json({
            success: false,
            message: 'Project title is required and must not exceed 200 characters.'
        });
    }

    if (!projectType || projectType.length > 100) {
        return res.status(400).json({
            success: false,
            message: 'Enter a valid project type.'
        });
    }

    if (description.length > 5000) {
        return res.status(400).json({
            success: false,
            message: 'Project description is too long.'
        });
    }

    if (!isValidProjectData(projectData)) {
        return res.status(400).json({
            success: false,
            message: 'Project data must be a JSON object.'
        });
    }

    if (!allowedVisibility.includes(visibility)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid project visibility.'
        });
    }

    try {
        const result = await pool.query(
            `INSERT INTO projects (
                user_id,
                title,
                project_type,
                description,
                project_data,
                visibility,
                project_status
            )
            VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'draft')
            RETURNING *`,
            [
                req.user.id,
                title,
                projectType,
                description,
                JSON.stringify(projectData),
                visibility
            ]
        );

        return res.status(201).json({
            success: true,
            message: 'Project saved successfully.',
            project: result.rows[0]
        });

    } catch (error) {
        console.error('Create project error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to save this project.'
        });
    }
});

// ======================================
// LIST MY PROJECTS
// GET /api/projects
// ======================================

router.get('/', async (req, res) => {
    const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 20, 1),
        50
    );

    const offset = Math.max(
        parseInt(req.query.offset, 10) || 0,
        0
    );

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
             ORDER BY updated_at DESC
             LIMIT $2 OFFSET $3`,
            [req.user.id, limit, offset]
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
        console.error('List projects error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve your projects.'
        });
    }
});

// ======================================
// GET ONE PROJECT
// GET /api/projects/:id
// ======================================

router.get('/:id', async (req, res) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid project ID.'
        });
    }

    try {
        const result = await pool.query(
            `SELECT *
             FROM projects
             WHERE id = $1
               AND user_id = $2
             LIMIT 1`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: 'Project not found.'
            });
        }

        return res.json({
            success: true,
            project: result.rows[0]
        });

    } catch (error) {
        console.error('Get project error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to retrieve this project.'
        });
    }
});

// ======================================
// UPDATE PROJECT
// PATCH /api/projects/:id
// ======================================

router.patch('/:id', async (req, res) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid project ID.'
        });
    }

    const updates = [];
    const values = [];

    function addUpdate(column, value) {
        values.push(value);
        updates.push(`${column} = $${values.length}`);
    }

    if (req.body.title !== undefined) {
        if (
            typeof req.body.title !== 'string' ||
            !req.body.title.trim() ||
            req.body.title.trim().length > 200
        ) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid project title.'
            });
        }

        addUpdate('title', req.body.title.trim());
    }

    if (req.body.description !== undefined) {
        if (
            typeof req.body.description !== 'string' ||
            req.body.description.length > 5000
        ) {
            return res.status(400).json({
                success: false,
                message: 'Enter a valid project description.'
            });
        }

        addUpdate('description', req.body.description.trim());
    }

    if (req.body.project_data !== undefined) {
        if (!isValidProjectData(req.body.project_data)) {
            return res.status(400).json({
                success: false,
                message: 'Project data must be a JSON object.'
            });
        }

        addUpdate(
            'project_data',
            JSON.stringify(req.body.project_data)
        );

        updates[updates.length - 1] =
            updates[updates.length - 1].replace(
                '= $',
                '= $'
            ) + '::jsonb';
    }

    if (req.body.visibility !== undefined) {
        if (!allowedVisibility.includes(req.body.visibility)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid project visibility.'
            });
        }

        addUpdate('visibility', req.body.visibility);
    }

    if (updates.length === 0) {
        return res.status(400).json({
            success: false,
            message: 'No valid project changes were provided.'
        });
    }

    updates.push('updated_at = NOW()');

    values.push(req.params.id);
    const projectIdPosition = values.length;

    values.push(req.user.id);
    const userIdPosition = values.length;

    try {
        const result = await pool.query(
            `UPDATE projects
             SET ${updates.join(', ')}
             WHERE id = $${projectIdPosition}
               AND user_id = $${userIdPosition}
             RETURNING *`,
            values
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: 'Project not found.'
            });
        }

        return res.json({
            success: true,
            message: 'Project updated successfully.',
            project: result.rows[0]
        });

    } catch (error) {
        console.error('Update project error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to update this project.'
        });
    }
});

// ======================================
// DELETE PROJECT
// DELETE /api/projects/:id
// ======================================

router.delete('/:id', async (req, res) => {
    if (!validId(req.params.id)) {
        return res.status(400).json({
            success: false,
            message: 'Invalid project ID.'
        });
    }

    try {
        const result = await pool.query(
            `DELETE FROM projects
             WHERE id = $1
               AND user_id = $2
             RETURNING id`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: 'Project not found.'
            });
        }

        return res.json({
            success: true,
            message: 'Project deleted successfully.'
        });

    } catch (error) {
        console.error('Delete project error:', error.message);

        return res.status(500).json({
            success: false,
            message: 'Unable to delete this project.'
        });
    }
});

module.exports = router;
        
