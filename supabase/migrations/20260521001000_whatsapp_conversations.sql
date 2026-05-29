-- CutTheCrapp — inbound WhatsApp conversation state

ALTER TABLE hirers
  ADD COLUMN IF NOT EXISTS whatsapp_opted_out_at TIMESTAMPTZ;

COMMENT ON COLUMN hirers.whatsapp_opted_out_at IS
  'Set when a hirer replies STOP to WhatsApp notifications.';

CREATE TABLE IF NOT EXISTS whatsapp_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  role_id UUID REFERENCES roles(id) ON DELETE SET NULL,
  whatsapp_number TEXT NOT NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hirer_id, whatsapp_number)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_hirer_updated
  ON whatsapp_conversations (hirer_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_role
  ON whatsapp_conversations (role_id)
  WHERE role_id IS NOT NULL;

ALTER TABLE whatsapp_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_conversations_select_own_hirer ON whatsapp_conversations;
CREATE POLICY whatsapp_conversations_select_own_hirer
  ON whatsapp_conversations
  FOR SELECT
  TO authenticated
  USING (
    hirer_id IN (
      SELECT id FROM hirers WHERE auth_user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES whatsapp_conversations(id) ON DELETE CASCADE,
  hirer_id UUID NOT NULL REFERENCES hirers(id) ON DELETE CASCADE,
  role_id UUID REFERENCES roles(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  message_body TEXT NOT NULL,
  message_type TEXT NOT NULL DEFAULT 'text',
  whatsapp_message_id TEXT,
  in_reply_to TEXT,
  intent TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_messages_provider_id
  ON whatsapp_messages (whatsapp_message_id)
  WHERE whatsapp_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_conversation_created
  ON whatsapp_messages (conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_hirer_created
  ON whatsapp_messages (hirer_id, created_at DESC);

ALTER TABLE whatsapp_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_messages_select_own_hirer ON whatsapp_messages;
CREATE POLICY whatsapp_messages_select_own_hirer
  ON whatsapp_messages
  FOR SELECT
  TO authenticated
  USING (
    hirer_id IN (
      SELECT id FROM hirers WHERE auth_user_id = auth.uid()
    )
  );
