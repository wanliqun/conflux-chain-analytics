export function up(pgm) {
  pgm.sql(`
    CREATE TABLE analytics.meson_checkpoint (
      first_block bigint PRIMARY KEY,
      end_block bigint NOT NULL CHECK (end_block > first_block),
      next_block bigint NOT NULL CHECK (next_block >= first_block AND next_block <= end_block),
      contract jsonb NOT NULL
    );
    CREATE TABLE analytics.meson_segment (
      first_block bigint PRIMARY KEY,
      end_block bigint NOT NULL CHECK (end_block > first_block),
      from_time bigint NOT NULL,
      to_time bigint NOT NULL CHECK (to_time >= from_time),
      anchor jsonb NOT NULL,
      data_version text NOT NULL CHECK (data_version ~ '^[0-9a-f]{64}$')
    );
    CREATE TABLE analytics.meson_event (
      event_id text PRIMARY KEY,
      segment_first bigint NOT NULL REFERENCES analytics.meson_segment(first_block),
      block_number bigint NOT NULL,
      block_hash text NOT NULL,
      log_index bigint NOT NULL,
      tx_hash text NOT NULL,
      event_time bigint NOT NULL,
      direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
      asset text,
      counterparty text,
      amount numeric,
      reason text,
      document jsonb NOT NULL,
      UNIQUE (block_hash, log_index)
    );
    CREATE INDEX meson_event_time ON analytics.meson_event (event_time, block_number, log_index);
    CREATE INDEX meson_event_segment ON analytics.meson_event (segment_first);
    CREATE TABLE analytics.meson_verification (
      first_block bigint PRIMARY KEY REFERENCES analytics.meson_segment(first_block),
      data_version text NOT NULL CHECK (data_version ~ '^[0-9a-f]{64}$'),
      evidence jsonb NOT NULL,
      registered_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE FUNCTION analytics.guard_meson_event_insert() RETURNS trigger
      LANGUAGE plpgsql SET search_path TO pg_catalog, analytics AS $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM analytics.meson_checkpoint c
        JOIN analytics.meson_segment s ON s.first_block = NEW.segment_first
        WHERE c.next_block = s.first_block AND s.first_block >= c.first_block AND s.end_block <= c.end_block
          AND NEW.block_number >= s.first_block AND NEW.block_number < s.end_block) THEN
        RAISE EXCEPTION 'Meson events can be inserted only for the open checkpoint segment';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER meson_event_open_segment BEFORE INSERT ON analytics.meson_event
      FOR EACH ROW EXECUTE FUNCTION analytics.guard_meson_event_insert();
    GRANT SELECT ON analytics.meson_checkpoint, analytics.meson_segment, analytics.meson_event,
      analytics.meson_verification TO analytics_indexer, analytics_http;
    GRANT INSERT ON analytics.meson_checkpoint, analytics.meson_segment, analytics.meson_event TO analytics_indexer;
    GRANT UPDATE (next_block) ON analytics.meson_checkpoint TO analytics_indexer;
  `);
}

export function down(pgm) {
  pgm.sql(`DROP TABLE analytics.meson_verification, analytics.meson_event, analytics.meson_segment, analytics.meson_checkpoint;
    DROP FUNCTION analytics.guard_meson_event_insert();`);
}
