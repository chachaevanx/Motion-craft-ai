'use strict';

const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must contain at least 32 characters.');
}

async function requireAuth(req, res, next) {
  try {
    const authorization = req.headers.authorization || '';

    if (!authorization.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    const token = authorization.slice(7);

    const decoded = jwt.verify(token, JWT_SECRET, {
      issuer: 'motioncraft-ai'
    });

    const result = await req.db.query(
      `SELECT id, email, role, account_status
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [decoded.id]
    );

    if (
      !result.rows.length ||
      result.rows[0].account_status !== 'active'
    ) {
      return res.status(401).json({
        success: false,
        message: 'Account is inactive or unavailable.'
      });
    }

    req.user = {
      id: result.rows[0].id,
      email: result.rows[0].email,
      role: result.rows[0].role
    };

    next();

  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication token.'
    });
  }
}

module.exports = { requireAuth };
