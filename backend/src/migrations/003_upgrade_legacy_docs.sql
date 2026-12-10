-- Upgrade path from legacy schema:
--   documents rows acted as versions (superseded/version/storage_path)
--   chunks held embeddings
-- To:
--   documents (logical) + document_versions + document_chunks + message_sources

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'chunks'
  ) THEN
    -- 001 may have created empty new tables before this upgrade runs.
    DROP TABLE IF EXISTS document_chunks CASCADE;
    DROP TABLE IF EXISTS document_versions CASCADE;

    ALTER TABLE documents RENAME TO documents_legacy;

    CREATE TABLE documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (owner_id, filename)
    );

    CREATE TABLE document_versions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      version INT NOT NULL,
      storage_path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processing',
      page_count INT,
      scanned_page_warning INT DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (document_id, version)
    );

    CREATE TABLE document_chunks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      version_id UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
      document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      page INT,
      chunk_index INT NOT NULL,
      content TEXT NOT NULL,
      embedding vector(768),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    INSERT INTO documents (id, owner_id, filename, created_at)
    SELECT gen_random_uuid(), owner_id, filename, MIN(created_at)
    FROM documents_legacy
    GROUP BY owner_id, filename;

    INSERT INTO document_versions (
      id, document_id, owner_id, version, storage_path, status,
      page_count, scanned_page_warning, is_active, created_at
    )
    SELECT
      l.id,
      d.id,
      l.owner_id,
      l.version,
      l.storage_path,
      l.status,
      l.page_count,
      COALESCE(l.scanned_page_warning, 0),
      (l.superseded = false AND l.status = 'ready'),
      l.created_at
    FROM documents_legacy l
    JOIN documents d ON d.owner_id = l.owner_id AND d.filename = l.filename;

    INSERT INTO document_chunks (
      id, version_id, document_id, owner_id, page, chunk_index, content, embedding, created_at
    )
    SELECT
      c.id,
      c.document_id,
      v.document_id,
      c.owner_id,
      c.page,
      c.chunk_index,
      c.content,
      c.embedding,
      c.created_at
    FROM chunks c
    JOIN document_versions v ON v.id = c.document_id;

    DROP TABLE chunks;
    DROP TABLE documents_legacy;

    CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner_id);
    CREATE INDEX IF NOT EXISTS idx_document_versions_document ON document_versions(document_id);
    CREATE INDEX IF NOT EXISTS idx_document_versions_owner_active ON document_versions(owner_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_document_chunks_owner ON document_chunks(owner_id);
    CREATE INDEX IF NOT EXISTS idx_document_chunks_version ON document_chunks(version_id);
    CREATE INDEX IF NOT EXISTS idx_document_chunks_document ON document_chunks(document_id);
    CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding ON document_chunks USING hnsw (embedding vector_cosine_ops);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS message_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  page INT,
  snippet TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_message_sources_message ON message_sources(message_id);
CREATE INDEX IF NOT EXISTS idx_message_sources_owner ON message_sources(owner_id);
