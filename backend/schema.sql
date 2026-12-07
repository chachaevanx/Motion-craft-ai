-- ==========================================
-- MOTIONCRAFT AI DATABASE
-- Initial database schema
-- ==========================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. USER ACCOUNTS

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,

    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    account_status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (account_status IN ('active', 'suspended', 'deleted')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique
ON users (LOWER(email));

-- 2. CREDIT ACCOUNTS

CREATE TABLE IF NOT EXISTS credit_accounts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

    purchased_credits BIGINT NOT NULL DEFAULT 0
        CHECK (purchased_credits >= 0),

    bonus_credits BIGINT NOT NULL DEFAULT 0
        CHECK (bonus_credits >= 0),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. CREDIT TRANSACTION LEDGER

CREATE TABLE IF NOT EXISTS credit_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

    transaction_type VARCHAR(30) NOT NULL
        CHECK (transaction_type IN (
            'signup_bonus',
            'referral_bonus',
            'purchase',
            'bonus',
            'generation_charge',
            'generation_refund',
            'admin_adjustment'
        )),

    purchased_change BIGINT NOT NULL DEFAULT 0,
    bonus_change BIGINT NOT NULL DEFAULT 0,

    description TEXT,

    reference_id VARCHAR(150),
    idempotency_key VARCHAR(150) UNIQUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS credit_transactions_user_idx
ON credit_transactions(user_id, created_at DESC);

-- 4. CREATIVE PROJECTS

CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

    title VARCHAR(200) NOT NULL,
    project_type VARCHAR(60) NOT NULL DEFAULT 'general',

    description TEXT,
    project_data JSONB NOT NULL DEFAULT '{}'::JSONB,

    visibility VARCHAR(20) NOT NULL DEFAULT 'private'
        CHECK (visibility IN ('private', 'unlisted', 'public')),

    project_status VARCHAR(20) NOT NULL DEFAULT 'draft'
        CHECK (project_status IN (
            'draft',
            'processing',
            'completed',
            'failed',
            'archived'
        )),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS projects_user_idx
ON projects(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS projects_visibility_idx
ON projects(visibility);

-- 5. PAYMENT RECORDS

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

    provider VARCHAR(30) NOT NULL DEFAULT 'mpesa',

    phone_number VARCHAR(20),
    amount_kes NUMERIC(12,2) NOT NULL CHECK (amount_kes > 0),

    credits_awarded BIGINT NOT NULL DEFAULT 0
        CHECK (credits_awarded >= 0),

    bonus_awarded BIGINT NOT NULL DEFAULT 0
        CHECK (bonus_awarded >= 0),

    merchant_request_id VARCHAR(150),
    checkout_request_id VARCHAR(150),
    mpesa_receipt_number VARCHAR(100),

    payment_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (payment_status IN (
            'pending',
            'successful',
            'failed',
            'cancelled'
        )),

    result_code VARCHAR(30),
    result_description TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (checkout_request_id),
    UNIQUE (mpesa_receipt_number)
);

CREATE INDEX IF NOT EXISTS payments_user_idx
ON payments(user_id, created_at DESC);

-- 6. REFERRALS

CREATE TABLE IF NOT EXISTS referrals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    referrer_user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    referred_user_id UUID NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

    referral_code VARCHAR(40) NOT NULL,

    referrer_reward BIGINT NOT NULL DEFAULT 10,
    referred_reward BIGINT NOT NULL DEFAULT 5,

    reward_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (reward_status IN ('pending', 'awarded', 'rejected')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (referred_user_id),

    CHECK (referrer_user_id <> referred_user_id)
);

CREATE INDEX IF NOT EXISTS referrals_referrer_idx
ON referrals(referrer_user_id);

-- 7. GENERATION JOBS

CREATE TABLE IF NOT EXISTS generation_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,

    service_type VARCHAR(60) NOT NULL,
    provider VARCHAR(60),

    job_status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (job_status IN (
            'queued',
            'processing',
            'completed',
            'failed',
            'cancelled'
        )),

    credits_charged BIGINT NOT NULL DEFAULT 0
        CHECK (credits_charged >= 0),

    provider_job_id VARCHAR(150),
    output_location TEXT,
    error_message TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS generation_jobs_user_idx
ON generation_jobs(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS generation_jobs_status_idx
ON generation_jobs(job_status);

-- ==========================================
-- DATABASE SETUP COMPLETE
-- ==========================================
