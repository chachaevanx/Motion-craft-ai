-- =====================================================
-- MOTIONCRAFT AI
-- INITIAL DATABASE SCHEMA
-- PostgreSQL / Neon
-- =====================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =====================================================
-- 1. USERS
-- =====================================================

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    password_hash TEXT,
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    account_status VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (account_status IN ('active', 'suspended', 'deleted')),
    role VARCHAR(20) NOT NULL DEFAULT 'user'
        CHECK (role IN ('user', 'admin')),
    referral_code VARCHAR(30) UNIQUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique
ON users (LOWER(email));

-- =====================================================
-- 2. CREDIT ACCOUNTS
-- =====================================================

CREATE TABLE IF NOT EXISTS credit_accounts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    purchased_credits BIGINT NOT NULL DEFAULT 0
        CHECK (purchased_credits >= 0),
    bonus_credits BIGINT NOT NULL DEFAULT 0
        CHECK (bonus_credits >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- 3. CREDIT TRANSACTION LEDGER
-- =====================================================

CREATE TABLE IF NOT EXISTS credit_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_type VARCHAR(40) NOT NULL
        CHECK (
            transaction_type IN (
                'signup_bonus',
                'referral_bonus',
                'purchase',
                'generation_charge',
                'generation_refund',
                'admin_adjustment'
            )
        ),
    purchased_change BIGINT NOT NULL DEFAULT 0,
    bonus_change BIGINT NOT NULL DEFAULT 0,
    description TEXT,
    reference_id UUID,
    idempotency_key VARCHAR(200) UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- 4. PROJECTS
-- =====================================================

CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    project_type VARCHAR(80) NOT NULL,
    description TEXT,
    project_data JSONB NOT NULL DEFAULT '{}'::JSONB,
    visibility VARCHAR(20) NOT NULL DEFAULT 'private'
        CHECK (visibility IN ('private', 'unlisted', 'public')),
    project_status VARCHAR(20) NOT NULL DEFAULT 'draft'
        CHECK (
            project_status IN (
                'draft',
                'processing',
                'completed',
                'failed',
                'archived'
            )
        ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- 5. M-PESA PAYMENTS
-- =====================================================

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    provider VARCHAR(30) NOT NULL DEFAULT 'mpesa',
    phone_number VARCHAR(20) NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    credits BIGINT NOT NULL DEFAULT 0 CHECK (credits >= 0),
    bonus_credits BIGINT NOT NULL DEFAULT 0 CHECK (bonus_credits >= 0),
    merchant_request_id VARCHAR(150),
    checkout_request_id VARCHAR(150) UNIQUE,
    mpesa_receipt_number VARCHAR(50) UNIQUE,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (
            status IN (
                'pending',
                'successful',
                'failed',
                'cancelled'
            )
        ),
    result_code VARCHAR(30),
    result_description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- 6. REFERRALS
-- =====================================================

CREATE TABLE IF NOT EXISTS referrals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    referrer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referred_user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    referral_code VARCHAR(30) NOT NULL,
    referrer_reward INTEGER NOT NULL DEFAULT 10,
    referred_reward INTEGER NOT NULL DEFAULT 5,
    reward_status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (reward_status IN ('pending', 'completed', 'rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    CHECK (referrer_user_id <> referred_user_id)
);

-- =====================================================
-- 7. AI GENERATION JOBS
-- =====================================================

CREATE TABLE IF NOT EXISTS generation_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    service_type VARCHAR(80) NOT NULL,
    provider VARCHAR(100) NOT NULL DEFAULT 'pending_provider',
    job_status VARCHAR(20) NOT NULL DEFAULT 'queued'
        CHECK (
            job_status IN (
                'queued',
                'processing',
                'completed',
                'failed',
                'cancelled'
            )
        ),
    credits_charged INTEGER NOT NULL DEFAULT 0
        CHECK (credits_charged >= 0),
    provider_job_id VARCHAR(200),
    job_payload JSONB NOT NULL DEFAULT '{}'::JSONB,
    output_location TEXT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- 8. USER FILE STORAGE RECORDS
-- =====================================================

CREATE TABLE IF NOT EXISTS user_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    original_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(150) NOT NULL,
    file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
    storage_key VARCHAR(500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_files_user_active_idx
ON user_files (user_id, created_at DESC)
WHERE deleted_at IS NULL;

-- =====================================================
-- 9. NOTIFICATIONS
-- =====================================================

CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    notification_type VARCHAR(50) NOT NULL DEFAULT 'general',
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    related_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notifications_user_created_idx
ON notifications (user_id, created_at DESC);

-- =====================================================
-- 10. SUPPORT TICKETS
-- =====================================================

CREATE TABLE IF NOT EXISTS support_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject VARCHAR(180) NOT NULL,
    category VARCHAR(40) NOT NULL DEFAULT 'other',
    status VARCHAR(20) NOT NULL DEFAULT 'open'
        CHECK (
            status IN ('open', 'in_progress', 'resolved', 'closed')
        ),
    priority VARCHAR(20) NOT NULL DEFAULT 'normal'
        CHECK (
            priority IN ('low', 'normal', 'high', 'urgent')
        ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS support_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    sender_type VARCHAR(20) NOT NULL
        CHECK (sender_type IN ('user', 'admin')),
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- 11. PUBLIC CONTACT ENQUIRIES
-- =====================================================

CREATE TABLE IF NOT EXISTS contact_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    category VARCHAR(40) NOT NULL DEFAULT 'general',
    subject VARCHAR(180) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'new'
        CHECK (status IN ('new', 'reviewed', 'replied', 'closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- 12. REUSABLE CHARACTERS
-- =====================================================

CREATE TABLE IF NOT EXISTS characters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    character_name VARCHAR(100) NOT NULL,
    description TEXT DEFAULT '',
    appearance JSONB NOT NULL DEFAULT '{}'::JSONB,
    clothing JSONB NOT NULL DEFAULT '{}'::JSONB,
    voice_settings JSONB NOT NULL DEFAULT '{}'::JSONB,
    reference_image_key VARCHAR(500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS characters_user_active_idx
ON characters (user_id, updated_at DESC)
WHERE deleted_at IS NULL;

-- =====================================================
-- 13. USER MEDIA
-- =====================================================

CREATE TABLE IF NOT EXISTS user_media (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    original_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(150) NOT NULL,
    media_category VARCHAR(30) NOT NULL
        CHECK (
            media_category IN (
                'photo',
                'audio',
                'video',
                'document',
                'other'
            )
        ),
    file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
    description VARCHAR(1000) DEFAULT '',
    storage_key VARCHAR(500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_media_user_active_idx
ON user_media (user_id, created_at DESC)
WHERE deleted_at IS NULL;

-- =====================================================
-- 14. USER EXPORTS
-- =====================================================

CREATE TABLE IF NOT EXISTS user_exports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    export_name VARCHAR(255) NOT NULL,
    export_type VARCHAR(30) NOT NULL,
    file_format VARCHAR(20) NOT NULL,
    quality VARCHAR(30) NOT NULL DEFAULT 'not_applicable',
    file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
    storage_key VARCHAR(500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS user_exports_user_active_idx
ON user_exports (user_id, created_at DESC)
WHERE deleted_at IS NULL;

-- =====================================================
-- 15. IMPORTANT LOOKUP INDEXES
-- =====================================================

CREATE INDEX IF NOT EXISTS credit_transactions_user_idx
ON credit_transactions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS payments_user_idx
ON payments (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS projects_user_idx
ON projects (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS projects_public_gallery_idx
ON projects (updated_at DESC)
WHERE visibility = 'public'
  AND project_status = 'completed';

CREATE INDEX IF NOT EXISTS generation_jobs_user_idx
ON generation_jobs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS referrals_referrer_idx
ON referrals (referrer_user_id);

CREATE INDEX IF NOT EXISTS support_tickets_user_idx
ON support_tickets (user_id, updated_at DESC);

-- =====================================================
-- END OF INITIAL SCHEMA
-- =====================================================
    
