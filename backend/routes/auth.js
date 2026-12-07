'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const router = express.Router();

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must contain at least 32 characters.');
}

function generateReferralCode() {
  return crypto.randomBytes(6).toString('hex').toUpperCase();
}

function createToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role
    },
    JWT_SECRET,
    {
      expiresIn: '7d',
      issuer: 'motioncraft-ai'
    }
  );
}

// ==========================================
// REGISTER
// POST /api/auth/register
// ==========================================

router.post('/register', async (req, res) => {
  const client = await req.db.connect();

  try {
    const { full_name, email, password } = req.body;

    if (
      typeof full_name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Full name, email and password are required.'
      });
    }

    const cleanName = full_name.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (cleanName.length < 2 || cleanName.length > 150) {
      return res.status(400).json({
        success: false,
        message: 'Full name must be between 2 and 150 characters.'
      });
    }

    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
      cleanEmail.length > 255
    ) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid email address.'
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        success: false,
        message: 'Password must be between 8 and 128 characters.'
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await client.query('BEGIN');

    const existing = await client.query(
      `SELECT id
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [cleanEmail]
    );

    if (existing.rows.length) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.'
      });
    }

    let user;
    let attempts = 0;

    // Retry in the extremely unlikely event of a referral-code collision.
    while (!user && attempts < 5) {
      attempts++;

      try {
        const referralCode = generateReferralCode();

        const result = await client.query(
          `INSERT INTO users (
              full_name,
              email,
              password_hash,
              referral_code,
              account_status,
              role
           )
           VALUES ($1, $2, $3, $4, 'active', 'user')
           RETURNING id, full_name, email, role, referral_code, created_at`,
          [
            cleanName,
            cleanEmail,
            passwordHash,
            referralCode
          ]
        );

        user = result.rows[0];

      } catch (error) {
        if (error.code === '23505' && attempts < 5) {
          continue;
        }

        throw error;
      }
    }

    if (!user) {
      throw new Error('Unable to generate a unique referral code.');
    }

    await client.query(
      `INSERT INTO credit_accounts (
          user_id,
          purchased_credits,
          bonus_credits
       )
       VALUES ($1, 0, 10)`,
      [user.id]
    );

    await client.query(
      `INSERT INTO credit_transactions (
          user_id,
          transaction_type,
          purchased_change,
          bonus_change,
          description,
          idempotency_key
       )
       VALUES ($1, 'signup_bonus', 0, 10, $2, $3)`,
      [
        user.id,
        'Welcome signup bonus',
        `signup_bonus:${user.id}`
      ]
    );

    await client.query('COMMIT');

    const token = createToken(user);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        referral_code: user.referral_code,
        created_at: user.created_at
      },
      credits: {
        signup_bonus: 10,
        total: 10
      },
      email_verification_required: true
    });

  } catch (error) {
    await client.query('ROLLBACK');

    console.error('Registration error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to create your account.'
    });

  } finally {
    client.release();
  }
});

// ==========================================
// LOGIN
// POST /api/auth/login
// ==========================================

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (
      typeof email !== 'string' ||
      typeof password !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    const result = await req.db.query(
      `SELECT
          id,
          full_name,
          email,
          password_hash,
          role,
          account_status,
          referral_code
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [cleanEmail]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const user = result.rows[0];

    if (
      user.account_status !== 'active' ||
      !user.password_hash
    ) {
      return res.status(403).json({
        success: false,
        message: 'This account cannot sign in using a password.'
      });
    }

    const validPassword = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!validPassword) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    await req.db.query(
      `UPDATE users
       SET last_login_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [user.id]
    );

    const token = createToken(user);

    return res.json({
      success: true,
      message: 'Login successful.',
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        referral_code: user.referral_code
      }
    });

  } catch (error) {
    console.error('Login error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to sign in.'
    });
  }
});

// ==========================================
// VERIFY CURRENT TOKEN
// GET /api/auth/me
// ==========================================

router.get('/me', async (req, res) => {
  try {
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : null;

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET, {
      issuer: 'motioncraft-ai'
    });

    const result = await req.db.query(
      `SELECT
          id,
          full_name,
          email,
          role,
          account_status,
          email_verified,
          referral_code,
          created_at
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
        message: 'Account not found or inactive.'
      });
    }

    return res.json({
      success: true,
      user: result.rows[0]
    });

  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired authentication token.'
    });
  }
});

// ==========================================
// LOGOUT
// POST /api/auth/logout
// ==========================================

router.post('/logout', (req, res) => {
  return res.json({
    success: true,
    message: 'Please clear your login token on this device.'
  });
});

module.exports = router;
            
