-- Logs every Q→retrieved chunks→answer for tuning / fine-tune dataset later.
CREATE TABLE IF NOT EXISTS answer_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  retrieved_chunks JSONB NOT NULL DEFAULT '[]'::jsonb,
  distances JSONB NOT NULL DEFAULT '[]'::jsonb,
  refused BOOLEAN NOT NULL DEFAULT false,
  feedback TEXT CHECK (feedback IS NULL OR feedback IN ('up', 'down')),
  feedback_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_answer_logs_owner ON answer_logs(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_answer_logs_feedback ON answer_logs(feedback);
CREATE INDEX IF NOT EXISTS idx_answer_logs_message ON answer_logs(message_id);
