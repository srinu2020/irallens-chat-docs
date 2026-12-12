-- Persist why a version failed (rate limit, timeout, parse error, etc.).
ALTER TABLE document_versions
  ADD COLUMN IF NOT EXISTS error_message TEXT;
