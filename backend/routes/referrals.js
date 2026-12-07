'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/database');

const router = express.Router();

router.use(requireAuth);

// ==========================================
// GET MY REFERRAL CODE
// GET /api/referrals/my-code
// ==========================================

router.get('/my-code', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT referral_code
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [req.user.id]
    );

    if (!result.rows.length || !result.rows[0].referral_code) {
      return res.status(404).json({
        success: false,
        message: 'Referral code not found.'
      });
    }

    return res.json({
      success: true,
      referral_code: result.rows[0].referral_code,
      referral_link:
        'https://chachaevanx.github.io/Motion-craft-ai/?ref=' +
        encodeURIComponent(result.rows[0].referral_code),
      rewards: {
        referrer: 10,
        new_user: 5
      }
    });

  } catch (error) {
    console.error('Referral code error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve referral code.'
    });
  }
});

// ==========================================
// CLAIM REFERRAL
// POST /api/referrals/claim
// Body: { "referral_code": "ABC123" }
// ==========================================

router.post('/claim', async (req, res) => {
  const referralCode =
    typeof req.body.referral_code === 'string'
      ? req.body.referral_code.trim().toUpperCase()
      : '';

  if (!/^[A-F0-9]{12}$/.test(referralCode)) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid referral code.'
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Find the owner of the referral code.
    const referrerResult = await client.query(
      `SELECT id, referral_code
       FROM users
       WHERE referral_code = $1
         AND account_status = 'active'
       LIMIT 1`,
      [referralCode]
    );

    if (!referrerResult.rows.length) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        success: false,
        message: 'Referral code is invalid or inactive.'
      });
    }

    const referrerId = referrerResult.rows[0].id;
    const referredId = req.user.id;

    if (referrerId === referredId) {
      await client.query('ROLLBACK');

      return res.status(400).json({
        success: false,
        message: 'You cannot use your own referral code.'
      });
    }

    // Lock both user rows in a consistent order.
    const lockedUsers = await client.query(
      `SELECT id
       FROM users
       WHERE id = ANY($1::uuid[])
       ORDER BY id
       FOR UPDATE`,
      [[referrerId, referredId]]
    );

    if (lockedUsers.rows.length !== 2) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        success: false,
        message: 'Referral account could not be verified.'
      });
    }

    // A user can claim only one referral.
    const existing = await client.query(
      `SELECT id
       FROM referrals
       WHERE referred_user_id = $1
       LIMIT 1`,
      [referredId]
    );

    if (existing.rows.length) {
      await client.query('ROLLBACK');

      return res.status(409).json({
        success: false,
        message: 'You have already claimed a referral.'
      });
    }

    // Both accounts must have credit accounts.
    const accounts = await client.query(
      `SELECT user_id
       FROM credit_accounts
       WHERE user_id = ANY($1::uuid[])
       ORDER BY user_id
       FOR UPDATE`,
      [[referrerId, referredId]]
    );

    if (accounts.rows.length !== 2) {
      throw new Error('A referral credit account is missing.');
    }

    // Create the referral record.
    const referralResult = await client.query(
      `INSERT INTO referrals (
          referrer_user_id,
          referred_user_id,
          referral_code,
          referrer_reward,
          referred_reward,
          reward_status,
          completed_at
       )
       VALUES ($1, $2, $3, 10, 5, 'completed', NOW())
       RETURNING id`,
      [referrerId, referredId, referralCode]
    );

    const referralId = referralResult.rows[0].id;

    // Award 10 bonus credits to the referrer.
    await client.query(
      `UPDATE credit_accounts
       SET bonus_credits = bonus_credits + 10,
           updated_at = NOW()
       WHERE user_id = $1`,
      [referrerId]
    );

    // Award 5 bonus credits to the new user.
    await client.query(
      `UPDATE credit_accounts
       SET bonus_credits = bonus_credits + 5,
           updated_at = NOW()
       WHERE user_id = $1`,
      [referredId]
    );

    // Record referrer's reward.
    await client.query(
      `INSERT INTO credit_transactions (
          user_id,
          transaction_type,
          purchased_change,
          bonus_change,
          description,
          reference_id,
          idempotency_key
       )
       VALUES (
          $1,
          'referral_bonus',
          0,
          10,
          'Successful referral reward',
          $2,
          $3
       )`,
      [
        referrerId,
        referralId,
        `referral_referrer:${referralId}`
      ]
    );

    // Record new user's reward.
    await client.query(
      `INSERT INTO credit_transactions (
          user_id,
          transaction_type,
          purchased_change,
          bonus_change,
          description,
          reference_id,
          idempotency_key
       )
       VALUES (
          $1,
          'referral_bonus',
          0,
          5,
          'New user referral reward',
          $2,
          $3
       )`,
      [
        referredId,
        referralId,
        `referral_new_user:${referralId}`
      ]
    );

    await client.query('COMMIT');

    return res.json({
      success: true,
      message: 'Referral claimed successfully.',
      rewards: {
        referrer: 10,
        new_user: 5,
        awarded_to_you: 5
      }
    });

  } catch (error) {
    await client.query('ROLLBACK');

    console.error('Referral claim error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to process referral. Please try again.'
    });

  } finally {
    client.release();
  }
});

// ==========================================
// REFERRAL HISTORY
// GET /api/referrals/history
// ==========================================

router.get('/history', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
          r.id,
          r.referral_code,
          r.referrer_reward,
          r.referred_reward,
          r.reward_status,
          r.created_at,
          r.completed_at,
          CASE
            WHEN r.referrer_user_id = $1
            THEN referred.full_name
            ELSE referrer.full_name
          END AS other_user,
          CASE
            WHEN r.referrer_user_id = $1
            THEN 'referred'
            ELSE 'referrer'
          END AS relationship
       FROM referrals r
       JOIN users referrer
         ON referrer.id = r.referrer_user_id
       JOIN users referred
         ON referred.id = r.referred_user_id
       WHERE r.referrer_user_id = $1
          OR r.referred_user_id = $1
       ORDER BY r.created_at DESC
       LIMIT 100`,
      [req.user.id]
    );

    return res.json({
      success: true,
      referrals: result.rows
    });

  } catch (error) {
    console.error('Referral history error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve referral history.'
    });
  }
});

module.exports = router;
