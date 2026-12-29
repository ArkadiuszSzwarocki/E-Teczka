-- Migration: Add token versioning for session invalidation
-- Purpose: Implement token_version tracking to invalidate all device sessions on password reset
-- Related: docs/SESSION-INVALIDATION-DESIGN.md

-- Add token_version column to accounts table
ALTER TABLE accounts ADD COLUMN token_version INT UNSIGNED NOT NULL DEFAULT 1;

-- Create registered_devices table to track all active devices per account
CREATE TABLE IF NOT EXISTS registered_devices (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  device_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  device_name VARCHAR(255) CHARACTER SET utf8mb4 NULL,
  device_model VARCHAR(255) CHARACTER SET utf8mb4 NULL,
  device_os VARCHAR(255) CHARACTER SET utf8mb4 NULL,
  registered_at BIGINT UNSIGNED NOT NULL,
  last_seen_at BIGINT UNSIGNED NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE KEY unique_device_per_account (account_id, device_id),
  INDEX idx_account_active (account_id, is_active),
  INDEX idx_last_seen (last_seen_at),
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Index for cleanup queries: find inactive devices older than retention period
CREATE INDEX idx_cleanup ON registered_devices(is_active, registered_at);
