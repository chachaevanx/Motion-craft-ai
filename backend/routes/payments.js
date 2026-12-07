const express = require("express");
const axios = require("axios");
const crypto = require("crypto");

const { requireAuth } = require("../middleware/auth");
const { pool } = require("../config/database");

const router = express.Router();

const MPESA_ENV = process.env.MPESA_ENV || "production";

const BASE_URL =
    MPESA_ENV === "sandbox"
        ? "https://sandbox.safaricom.co.ke"
        : "https://api.safaricom.co.ke";

function normalizePhone(phone) {
    let value = String(phone || "").replace(/\s+/g, "");

    if (value.startsWith("+")) {
        value = value.substring(1);
    }

    if (value.startsWith("0")) {
        value = "254" + value.substring(1);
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
    const date = new Date();

    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Africa/Nairobi",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
    }).formatToParts(date);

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
        "MPESA_CONSUMER_KEY",
        "MPESA_CONSUMER_SECRET",
        "MPESA_SHORTCODE",
        "MPESA_PASSKEY",
        "MPESA_CALLBACK_URL"
    ];

    const missing = required.filter(
        name => !process.env[name]
    );

    if (missing.length) {
        throw new Error(
            "Missing M-Pesa environment configuration: " +
            missing.join(", ")
        );
    }

    if (!process.env.MPESA_CALLBACK_URL.startsWith("https://")) {
        throw new Error("M-Pesa callback URL must use HTTPS.");
    }

    return {
        consumerKey: process.env.MPESA_CONSUMER_KEY,
        consumerSecret: process.env.MPESA_CONSUMER_SECRET,
        shortcode: process.env.MPESA_SHORTCODE,
        passkey: process.env.MPESA_PASSKEY,
        callbackUrl: process.env.MPESA_CALLBACK_URL,
        transactionType:
            process.env.MPESA_TRANSACTION_TYPE ||
            "CustomerBuyGoodsOnline"
    };
}

async function getAccessToken(config) {
    const credentials = Buffer.from(
        config.consumerKey + ":" + config.consumerSecret
    ).toString("base64");

    const response = await axios.get(
        `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
        {
            headers: {
                Authorization: `Basic ${credentials}`
            },
            timeout: 20000
        }
    );

    return response.data.access_token;
}

// ======================================
// INITIATE CREDIT PURCHASE
// POST /api/payments/stk-push
// ======================================

router.post("/stk-push", requireAuth, async (req, res) => {
    const amount = Number(req.body.amount);
    const phone = normalizePhone(req.body.phone);

    if (
        !Number.isInteger(amount) ||
        amount < 50 ||
        amount > 10000
    ) {
        return res.status(400).json({
            success: false,
            message: "Enter an amount between KSh50 and KSh10,000."
        });
    }

    if (!phone) {
        return res.status(400).json({
            success: false,
            message: "Enter a valid Kenyan M-Pesa phone number."
        });
    }

    const credits = amount;
    const bonus = calculateBonus(amount);

    let paymentId;
    let config;

    try {
        config = getMpesaConfiguration();

        const payment = await pool.query(
            `INSERT INTO payments
                (user_id, provider, phone, amount, credits, status)
             VALUES ($1, 'mpesa', $2, $3, $4, 'pending')
             RETURNING id`,
            [req.user.id, phone, amount, credits]
        );

        paymentId = payment.rows[0].id;

        const accessToken = await getAccessToken(config);

        const timestamp = getTimestamp();

        const password = Buffer.from(
            config.shortcode +
            config.passkey +
            timestamp
        ).toString("base64");

        const accountReference = "MC" +
            crypto.randomBytes(4).toString("hex").toUpperCase();

        const stkResponse = await axios.post(
            `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
            {
                BusinessShortCode: config.shortcode,
                Password: password,
                Timestamp: timestamp,
                TransactionType: config.transactionType,
                Amount: amount,
                PartyA: phone,
                PartyB: config.shortcode,
                PhoneNumber: phone,
                CallBackURL: config.callbackUrl,
                AccountReference: accountReference,
                TransactionDesc: "MotionCraft AI credits"
            },
            {
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    "Content-Type": "application/json"
                },
                timeout: 30000
            }
        );

        const data = stkResponse.data;

        if (
            String(data.ResponseCode) !== "0" ||
            !data.CheckoutRequestID
        ) {
            await pool.query(
                `UPDATE payments
                 SET status = 'failed',
                     result_description = $1
                 WHERE id = $2 AND user_id = $3`,
                [
                    data.ResponseDescription ||
                    "Safaricom did not accept the STK request.",
                    paymentId,
                    req.user.id
                ]
            );

            return res.status(400).json({
                success: false,
                message:
                    data.CustomerMessage ||
                    data.ResponseDescription ||
                    "Unable to initiate M-Pesa payment."
            });
        }

        await pool.query(
            `UPDATE payments
             SET merchant_request_id = $1,
                 checkout_request_id = $2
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
            message: "M-Pesa payment prompt sent. Enter your PIN on your phone.",
            payment_id: paymentId,
            checkout_request_id: data.CheckoutRequestID,
            amount,
            credits,
            bonus_credits: bonus,
            total_credits: credits + bonus,
            status: "pending"
        });

    } catch (error) {
        console.error(
            "M-Pesa initiation error:",
            error.response?.data || error.message
        );

        if (paymentId) {
            await pool.query(
                `UPDATE payments
                 SET status = 'failed',
                     result_description = $1
                 WHERE id = $2 AND status = 'pending'`,
                [
                    "Payment request could not be completed.",
                    paymentId
                ]
            ).catch(() => {});
        }

        return res.status(502).json({
            success: false,
            message: "Unable to initiate M-Pesa payment. Please try again."
        });
    }
});

// ======================================
// SAFARICOM PAYMENT CALLBACK
// POST /api/payments/callback
// ======================================

router.post("/callback", async (req, res) => {
    const callback = req.body?.Body?.stkCallback;

    if (!callback?.CheckoutRequestID) {
        return res.json({
            ResultCode: 0,
            ResultDesc: "Callback received."
        });
    }

    const checkoutId = callback.CheckoutRequestID;
    const resultCode = Number(callback.ResultCode);

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const paymentResult = await client.query(
            `SELECT *
             FROM payments
             WHERE checkout_request_id = $1
             FOR UPDATE`,
            [checkoutId]
        );

        if (!paymentResult.rows.length) {
            await client.query("ROLLBACK");

            console.error(
                "M-Pesa callback has an unknown checkout ID:",
                checkoutId
            );

            return res.json({
                ResultCode: 0,
                ResultDesc: "Callback received."
            });
        }

        const payment = paymentResult.rows[0];

        // Duplicate callbacks must never award credits twice.
        if (payment.status === "successful") {
            await client.query("COMMIT");

            return res.json({
                ResultCode: 0,
                ResultDesc: "Payment was already processed."
            });
        }

        if (payment.status !== "pending") {
            await client.query("COMMIT");

            return res.json({
                ResultCode: 0,
                ResultDesc: "Payment is not pending."
            });
        }

        if (resultCode !== 0) {
            await client.query(
                `UPDATE payments
                 SET status = 'failed',
                     result_code = $1,
                     result_description = $2
                 WHERE id = $3`,
                [
                    resultCode,
                    callback.ResultDesc || "M-Pesa payment failed.",
                    payment.id
                ]
            );

            await client.query("COMMIT");

            return res.json({
                ResultCode: 0,
                ResultDesc: "Failed payment recorded."
            });
        }

        const metadata = callback.CallbackMetadata;

        const paidAmount = Number(
            getMetadataValue(metadata, "Amount")
        );

        const receipt = getMetadataValue(
            metadata,
            "MpesaReceiptNumber"
        );

        const paidPhone = normalizePhone(
            getMetadataValue(metadata, "PhoneNumber")
        );

        if (
            paidAmount !== Number(payment.amount) ||
            !receipt ||
            !paidPhone ||
            paidPhone !== normalizePhone(payment.phone)
        ) {
            await client.query("ROLLBACK");

            console.error(
                "M-Pesa callback validation failed:",
                checkoutId
            );

            return res.json({
                ResultCode: 0,
                ResultDesc: "Callback received for review."
            });
        }

        const bonus = calculateBonus(Number(payment.amount));

        // Credit the account only after a successful callback.
        const creditResult = await client.query(
            `UPDATE credit_accounts
             SET purchased_credits = purchased_credits + $1,
                 bonus_credits = bonus_credits + $2
             WHERE user_id = $3
             RETURNING user_id`,
            [
                Number(payment.credits),
                bonus,
                payment.user_id
            ]
        );

        if (!creditResult.rows.length) {
            throw new Error("Customer credit account was not found.");
        }

        // Record the credit purchase in the ledger.
        await client.query(
            `INSERT INTO credit_transactions
                (user_id, transaction_type, purchased_change,
                 bonus_change, description, reference_id, idempotency_key)
             VALUES ($1, 'purchase', $2, $3, $4, $5, $6)`,
            [
                payment.user_id,
                Number(payment.credits),
                bonus,
                "M-Pesa credit purchase",
                receipt,
                `mpesa-${checkoutId}`
            ]
        );

        // Mark the payment successful.
        await client.query(
            `UPDATE payments
             SET status = 'successful',
                 mpesa_receipt_number = $1,
                 result_code = $2,
                 result_description = $3
             WHERE id = $4`,
            [
                receipt,
                resultCode,
                callback.ResultDesc,
                payment.id
            ]
        );

        await client.query("COMMIT");

        console.log(
            "MotionCraft AI payment completed:",
            receipt
        );

        return res.json({
            ResultCode: 0,
            ResultDesc: "Payment processed successfully."
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error(
            "M-Pesa callback processing error:",
            error.message
        );

        return res.status(500).json({
            ResultCode: 1,
            ResultDesc: "Payment processing failed."
        });

    } finally {
        client.release();
    }
});

// ======================================
// CHECK MY PAYMENT STATUS
// GET /api/payments/:id
// ======================================

router.get("/:id", requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT
                id,
                amount,
                credits,
                status,
                mpesa_receipt_number,
                result_description,
                created_at
             FROM payments
             WHERE id = $1 AND user_id = $2
             LIMIT 1`,
            [req.params.id, req.user.id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Payment record not found."
            });
        }

        const payment = result.rows[0];
        const credits = Number(payment.credits);
        const bonus = calculateBonus(Number(payment.amount));

        return res.json({
            success: true,
            payment: {
                ...payment,
                credits,
                bonus_credits:
                    payment.status === "successful" ? bonus : 0,
                total_credits:
                    payment.status === "successful"
                        ? credits + bonus
                        : 0
            }
        });

    } catch (error) {
        console.error("Payment status error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Unable to check payment status."
        });
    }
});

module.exports = router;
  
