-- Migration 20240030: Add currency column to roles table
-- The country, who_can_apply, visa_sponsorship_available, and relocation_support_available
-- columns already exist from migration 20240019.

ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'AED';
