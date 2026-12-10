export function up(pgm) {
  pgm.sql(`
    CREATE INDEX meson_segment_time ON analytics.meson_segment (from_time, to_time);
    CREATE TABLE analytics.meson_live_evidence (
      first_block bigint PRIMARY KEY REFERENCES analytics.meson_segment(first_block),
      data_version text NOT NULL CHECK (data_version ~ '^[0-9a-f]{64}$'),
      digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
      requests jsonb NOT NULL CHECK (jsonb_typeof(requests) = 'array')
    );
    CREATE TABLE analytics.meson_conflict (
      first_block bigint NOT NULL,
      kind text NOT NULL CHECK (kind IN ('canonical', 'data_version')),
      fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
      evidence jsonb NOT NULL,
      observed_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (first_block, kind, fingerprint)
    );
    CREATE FUNCTION analytics.audit_meson_change() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog, analytics AS $$
    DECLARE
      segment_block bigint;
      previous jsonb := to_jsonb(OLD);
      current_value jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
    BEGIN
      IF current_value IS NOT DISTINCT FROM previous THEN RETURN NULL; END IF;
      IF TG_TABLE_NAME = 'meson_event' THEN
        segment_block := OLD.segment_first;
      ELSE
        segment_block := OLD.first_block;
      END IF;
      INSERT INTO analytics.meson_conflict(first_block,kind,fingerprint,evidence)
      VALUES (segment_block,'data_version',encode(sha256(convert_to(previous::text || coalesce(current_value::text,''),'UTF8')),'hex'),
        jsonb_build_object('table',TG_TABLE_NAME,'operation',TG_OP,'previous',previous,'observed',current_value))
      ON CONFLICT DO NOTHING;
      IF TG_TABLE_NAME = 'meson_event' AND TG_OP = 'UPDATE' THEN
        IF NEW.segment_first <> OLD.segment_first THEN
        INSERT INTO analytics.meson_conflict(first_block,kind,fingerprint,evidence)
        VALUES (NEW.segment_first,'data_version',encode(sha256(convert_to(previous::text || current_value::text,'UTF8')),'hex'),
          jsonb_build_object('table',TG_TABLE_NAME,'operation',TG_OP,'previous',previous,'observed',current_value))
        ON CONFLICT DO NOTHING;
        END IF;
      END IF;
      RETURN NULL;
    END $$;
    CREATE TRIGGER meson_segment_change AFTER UPDATE OR DELETE ON analytics.meson_segment
      FOR EACH ROW EXECUTE FUNCTION analytics.audit_meson_change();
    CREATE TRIGGER meson_event_change AFTER UPDATE OR DELETE ON analytics.meson_event
      FOR EACH ROW EXECUTE FUNCTION analytics.audit_meson_change();
    CREATE TRIGGER meson_witness_change AFTER UPDATE OR DELETE ON analytics.meson_live_evidence
      FOR EACH ROW EXECUTE FUNCTION analytics.audit_meson_change();
    CREATE VIEW analytics.meson_reviewed_segment WITH (security_invoker=true) AS
      SELECT s.*,s.anchor->>'endHash' AS end_hash,
        CASE WHEN v.data_version=s.data_version AND c.kind IS NULL
          AND v.evidence->>'asset'='0xdd3d867db5ca13e5f055dd4484648fdddf3248eb'
          AND v.evidence->>'rule'='meson-pod-v1'
          AND v.evidence->>'method'='single-archive-independent-receipts-v1'
          AND (w.first_block IS NULL OR (w.digest=v.evidence->>'ledgerSha256' AND w.data_version=s.data_version))
        THEN v.evidence->>'ledgerSha256' END AS ledger,
        c.kind AS conflict,
        (v.data_version IS NOT NULL AND (v.data_version<>s.data_version OR
          (w.first_block IS NOT NULL AND (w.data_version<>s.data_version OR w.digest IS DISTINCT FROM v.evidence->>'ledgerSha256')))) AS stale_version
      FROM analytics.meson_segment s
      LEFT JOIN analytics.meson_verification v USING (first_block)
      LEFT JOIN analytics.meson_live_evidence w USING (first_block)
      LEFT JOIN LATERAL (SELECT kind FROM analytics.meson_conflict WHERE first_block=s.first_block
        ORDER BY CASE WHEN kind='canonical' THEN 0 ELSE 1 END LIMIT 1) c ON true
      WHERE EXISTS (SELECT FROM analytics.meson_checkpoint p WHERE p.first_block<=s.first_block AND p.next_block>=s.end_block
        AND p.contract->>'asset'='0xdd3d867db5ca13e5f055dd4484648fdddf3248eb' AND p.contract->>'rule'='meson-pod-v1');
    GRANT SELECT, INSERT ON analytics.meson_live_evidence, analytics.meson_conflict TO analytics_indexer;
    GRANT SELECT ON analytics.meson_live_evidence, analytics.meson_conflict, analytics.meson_reviewed_segment TO analytics_http;
  `);
}

export function down(pgm) {
  pgm.sql(`DROP VIEW analytics.meson_reviewed_segment;
    DROP TRIGGER meson_segment_change ON analytics.meson_segment;
    DROP TRIGGER meson_event_change ON analytics.meson_event;
    DROP TABLE analytics.meson_live_evidence, analytics.meson_conflict;
    DROP INDEX analytics.meson_segment_time;
    DROP FUNCTION analytics.audit_meson_change();`);
}
