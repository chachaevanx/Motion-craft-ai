'use strict';

const express = require('express');
const axios = require('axios');
const crypto = require('crypto');

const { requireAuth } = require('../middleware/auth');
const { pool } = require('../config/database');

const router = express.Router();

// ==========================================
// M-PESA CONFIGURATION
// ==========================================

const MPESA_ENV = process.env.MPESA_ENV || 'production';

if (!['sandbox', 'production'].includes(MPESA_ENV)) {
  throw new Error('MPESA_ENV must be sandbox or production.');
}

const BASE_URL =
  MPESA_ENV === 'sandbox'
    ? 'https://sandbox.safaricom.co.ke'
    : 'https://api.safaricom.co.ke';

// ==========================================
// HELPERS
// ==========================================

function normalizePhone(phone) {
  let value = String(phone || '').replace(/\s+/g, '');

  if (value.startsWith('+')) {
    value = value.substring(1);
  }

  if (value.startsWith('0')) {
    value = '254' + value.substring(1);
  }

  if (!/^254[17]\d{8}$/.test(value)) {
    return null;
  }

  return value;
}

function calculateBonus(amount) {
  return amount >= 200
    ? Math.floor(amount * 0.10)
    : 0;
}

function getTimestamp() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    values[part.type] = part.value;
  }

  return (
    values.year +
    values.month +
    values.day +
    values.hour +
    values.minute +
    values.second
  );
}

function getMetadataValue(metadata, name) {
  const item = metadata?.Item?.find(
    entry => entry.Name === name
  );

  return item?.Value ?? null;
}

function getMpesaConfiguration() {
  const required = [
    'MPESA_CONSUMER_KEY',
    'MPESA_CONSUMER_SECRET',
    'MPESA_SHORTCODE',
    'MPESA_PASSKEY',
    'MPESA_CALLBACK_URL'
  ];

  const missing = required.filter(
    name => !process.env[name]
  );

  if (missing.length) {
    throw new Error(
      'Missing M-Pesa configuration: ' + missing.join(', ')
    );
  }

  if (!process.env.MPESA_CALLBACK_URL.startsWith('https://')) {
    throw new Error('M-Pesa callback URL must use HTTPS.');
  }

  return {
    consumerKey: process.env.MPESA_CONSUMER_KEY,
    consumerSecret: process.env.MPESA_CONSUMER_SECRET,
    shortcode: process.env.MPESA_SHORTCODE,
    passkey: process.env.MPESA_PASSKEY,
    callbackUrl: process.env.MPESA_CALLBACK_URL,
    transactionType:
      process.env.MPESA_TRANSACTION_TYPE ||
      'CustomerBuyGoodsOnline'
  };
}

async function getAccessToken(config) {
  const credentials = Buffer.from(
    config.consumerKey + ':' + config.consumerSecret
  ).toString('base64');

  const response = await axios.get(
    `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
    {
      headers: {
        Authorization: `Basic ${credentials}`
      },
      timeout: 20000
    }
  );

  if (!response.data?.access_token) {
    throw new Error('Safaricom did not return an access token.');
  }

  return response.data.access_token;
}

function createStkPassword(config, timestamp) {
  return Buffer.from(
    config.shortcode + config.passkey + timestamp
  ).toString('base64');
}

// ==========================================
// VERIFY PAYMENT DIRECTLY WITH SAFARICOM
// ==========================================

async function querySafaricom(checkoutRequestId, config) {
  const accessToken = await getAccessToken(config);
  const timestamp = getTimestamp();

  const response = await axios.post(
    `${BASE_URL}/mpesa/stkpushquery/v1/query`,
    {
      BusinessShortCode: config.shortcode,
      Password: createStkPassword(config, timestamp),
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId
    },
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      timeout: 30000
    }
  );

  return response.data;
}

// ==========================================
// PROCESS VERIFIED PAYMENT
// Credits are awarded once, transactionally.
// ==========================================

async function completeVerifiedPayment(
  checkoutRequestId,
  callback
) {
  const config = getMpesaConfiguration();

  // Verify with Safaricom before touching credits.
  const verification = await querySafaricom(
    checkoutRequestId,
    config
  );

  if (
    String(verification.CheckoutRequestID) !==
    String(checkoutRequestId)
  ) {
    throw new Error('Safaricom checkout verification mismatch.');
  }

  if (String(verification.ResponseCode) !== '0') {
    throw new Error('Safaricom could not verify this payment yet.');
  }

  const verifiedResultCode = Number(verification.ResultCode);

  // Do not process a callback that disagrees with Safaricom.
  if (verifiedResultCode !== Number(callback.ResultCode)) {
    throw new Error('Callback and Safaricom payment results do not match.');
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const paymentResult = await client.query(
      `SELECT *
       FROM payments
       WHERE checkout_request_id = $1
       FOR UPDATE`,
      [checkoutRequestId]
    );

    if (!paymentResult.rows.length) {
      await client.query('ROLLBACK');
      return { processed: false, reason: 'unknown_payment' };
    }

    const payment = paymentResult.rows[0];

    // Idempotency: never award credits twice.
    if (payment.status === 'completed') {
      await client.query('COMMIT');

      return {
        processed: true,
        already_processed: true
      };
    }

    if (payment.status !== 'pending') {
      await client.query('COMMIT');

      return {
        processed: false,
        reason: 'payment_not_pending'
      };
    }

    // Confirm the merchant request where available.
    if (
      payment.merchant_request_id &&
      callback.MerchantRequestID &&
      payment.merchant_request_id !== callback.MerchantRequestID
    ) {
      throw new Error('Merchant request ID mismatch.');
    }

    // Safaricom has verified a failed or cancelled transaction.
    if (verifiedResultCode !== 0) {
      const cancelled = verifiedResultCode === 1032;

      await client.query(
        `UPDATE payments
         SET status = $1,
             result_code = $2,
             result_description = $3,
             updated_at = NOW()
         WHERE id = $4`,
        [
          cancelled ? 'cancelled' : 'failed',
          String(verifiedResultCode),
          verification.ResultDesc || 'M-Pesa payment was not completed.',
          payment.id
        ]
      );

      await client.query('COMMIT');

      return {
        processed: false,
        reason: cancelled ? 'cancelled' : 'failed'
      };
    }

    // Successful payments must include callback metadata.
    const metadata = callback.CallbackMetadata;

    const paidAmount = Number(
      getMetadataValue(metadata, 'Amount')
    );

    const receipt = getMetadataValue(
      metadata,
      'MpesaReceiptNumber'
    );

    const paidPhone = normalizePhone(
      getMetadataValue(metadata, 'PhoneNumber')
    );

    const expectedPhone = normalizePhone(payment.phone_number);

    if (
      !Number.isFinite(paidAmount) ||
      paidAmount !== Number(payment.amount) ||
      !receipt ||
      !paidPhone ||
      paidPhone !== expectedPhone
    ) {
      throw new Error('Payment amount, receipt or phone validation failed.');
    }

    const bonus = calculateBonus(Number(payment.amount));
    const credits = Number(payment.credits);

    // Record the ledger transaction first.
    // The unique idempotency key prevents duplicate entries.
    const ledger = await client.query(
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
          'purchase',
          $2,
          $3,
          'M-Pesa credit purchase',
          $4,
          $5
       )
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [
        payment.user_id,
        credits,
        bonus,
        payment.id,
        `mpesa-${checkoutRequestId}`
      ]
    );

    if (!ledger.rows.length) {
      throw new Error('Duplicate payment ledger entry detected.');
    }

    // Update the customer's credit account.
    const account = await client.query(
      `UPDATE credit_accounts
       SET purchased_credits = purchased_credits + $1,
           bonus_credits = bonus_credits + $2,
           updated_at = NOW()
       WHERE user_id = $3
       RETURNING user_id`,
      [credits, bonus, payment.user_id]
    );

    if (!account.rows.length) {
      throw new Error('Customer credit account was not found.');
    }

    // Mark payment completed only after all credit operations succeed.
    await client.query(
      `UPDATE payments
       SET status = 'completed',
           bonus_credits = $1,
           mpesa_receipt_number = $2,
           result_code = $3,
           result_description = $4,
           updated_at = NOW()
       WHERE id = $5`,
      [
        bonus,
        String(receipt),
        String(verifiedResultCode),
        verification.ResultDesc || 'Payment verified successfully.',
        payment.id
      ]
    );

    await client.query('COMMIT');

    console.log('Verified MotionCraft AI payment:', receipt);

    return {
      processed: true,
      credits,
      bonus_credits: bonus
    };

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;

  } finally {
    client.release();
  }
}

// ==========================================
// INITIATE CREDIT PURCHASE
// POST /api/payments/stk-push
// ==========================================

router.post('/stk-push', requireAuth, async (req, res) => {
  const amount = Number(req.body.amount);
  const phone = normalizePhone(req.body.phone);

  if (
    !Number.isInteger(amount) ||
    amount < 50 ||
    amount > 10000
  ) {
    return res.status(400).json({
      success: false,
      message: 'Enter an amount between KSh50 and KSh10,000.'
    });
  }

  if (!phone) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid Kenyan M-Pesa phone number.'
    });
  }

  let paymentId;

  try {
    const config = getMpesaConfiguration();

    const credits = amount;
    const bonus = calculateBonus(amount);

    // Create pending payment before contacting Safaricom.
    const payment = await pool.query(
      `INSERT INTO payments (
          user_id,
          provider,
          phone_number,
          amount,
          credits,
          bonus_credits,
          status
       )
       VALUES ($1, 'mpesa', $2, $3, $4, $5, 'pending')
       RETURNING id`,
      [
        req.user.id,
        phone,
        amount,
        credits,
        bonus
      ]
    );

    paymentId = payment.rows[0].id;

    const accessToken = await getAccessToken(config);
    const timestamp = getTimestamp();

    const accountReference =
      'MC' + crypto.randomBytes(4).toString('hex').toUpperCase();

    const response = await axios.post(
      `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
      {
        BusinessShortCode: config.shortcode,
        Password: createStkPassword(config, timestamp),
        Timestamp: timestamp,
        TransactionType: config.transactionType,
        Amount: amount,
        PartyA: phone,
        PartyB: config.shortcode,
        PhoneNumber: phone,
        CallBackURL: config.callbackUrl,
        AccountReference: accountReference,
        TransactionDesc: 'MotionCraft AI credits'
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        timeout: 30000
      }
    );

    const data = response.data;

    if (
      String(data.ResponseCode) !== '0' ||
      !data.CheckoutRequestID
    ) {
      await pool.query(
        `UPDATE payments
         SET status = 'failed',
             result_description = $1,
             updated_at = NOW()
         WHERE id = $2 AND user_id = $3 AND status = 'pending'`,
        [
          data.ResponseDescription ||
            'Safaricom did not accept the STK request.',
          paymentId,
          req.user.id
        ]
      );

      return res.status(400).json({
        success: false,
        message:
          data.CustomerMessage ||
          data.ResponseDescription ||
          'Unable to initiate M-Pesa payment.'
      });
    }

    await pool.query(
      `UPDATE payments
       SET merchant_request_id = $1,
           checkout_request_id = $2,
           updated_at = NOW()
       WHERE id = $3 AND user_id = $4`,
      [
        data.MerchantRequestID,
        data.CheckoutRequestID,
        paymentId,
        req.user.id
      ]
    );

    return res.status(202).json({
      success: true,
      message: 'M-Pesa prompt sent. Enter your PIN on your phone.',
      payment_id: paymentId,
      checkout_request_id: data.CheckoutRequestID,
      amount,
      credits,
      bonus_credits: bonus,
      total_credits: credits + bonus,
      status: 'pending'
    });

  } catch (error) {
    console.error(
      'M-Pesa initiation error:',
      error.response?.data || error.message
    );

    // Do not automatically mark a timeout as failed.
    // Safaricom may have received the request even if our
    // server did not receive its response.
    return res.status(502).json({
      success: false,
      payment_id: paymentId || null,
      status: paymentId ? 'pending' : null,
      message:
        'The payment request could not be confirmed. Check payment status before retrying.'
    });
  }
});

// ==========================================
// SAFARICOM PAYMENT CALLBACK
// POST /api/payments/callback
// ==========================================

router.post('/callback', async (req, res) => {
  const callback = req.body?.Body?.stkCallback;

  if (!callback?.CheckoutRequestID) {
    return res.status(400).json({
      ResultCode: 1,
      ResultDesc: 'Invalid callback payload.'
    });
  }

  try {
    const result = await completeVerifiedPayment(
      callback.CheckoutRequestID,
      callback
    );

    if (
      result.reason === 'unknown_payment' ||
      result.reason === 'payment_not_pending'
    ) {
      return res.json({
        ResultCode: 0,
        ResultDesc: 'Callback received.'
      });
    }

    return res.json({
      ResultCode: 0,
      ResultDesc: result.already_processed
        ? 'Payment already processed.'
        : 'Payment callback processed.'
    });

  } catch (error) {
    console.error(
      'M-Pesa callback verification error:',
      error.response?.data || error.message
    );

    // No credits are awarded when verification fails.
    // A retry or later reconciliation can process it.
    return res.status(503).json({
      ResultCode: 1,
      ResultDesc: 'Payment verification is temporarily unavailable.'
    });
  }
});

// ==========================================
// CHECK MY PAYMENT STATUS
// GET /api/payments/:id
// ==========================================

router.get('/:id', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
          id,
          amount,
          credits,
          bonus_credits,
          status,
          mpesa_receipt_number,
          result_code,
          result_description,
          created_at,
          updated_at
       FROM payments
       WHERE id = $1
         AND user_id = $2
       LIMIT 1`,
      [req.params.id, req.user.id]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        success: false,
        message: 'Payment record not found.'
      });
    }

    const payment = result.rows[0];
    const completed = payment.status === 'completed';

    const credits = Number(payment.credits);
    const bonus = Number(payment.bonus_credits || 0);

    return res.json({
      success: true,
      payment: {
        ...payment,
        amount: Number(payment.amount),
        credits: completed ? credits : 0,
        bonus_credits: completed ? bonus : 0,
        total_credits: completed ? credits + bonus : 0
      }
    });

  } catch (error) {
    console.error('Payment status error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to check payment status.'
    });
  }
});

module.exports = router;
      
