export function up(pgm) {
  pgm.sql(`
    CREATE TABLE analytics.oft_window (
      data_version text PRIMARY KEY,
      first_block bigint NOT NULL CHECK (first_block > 0),
      end_block bigint NOT NULL CHECK (end_block > first_block AND end_block - first_block <= 500),
      payload text NOT NULL,
      CHECK (data_version = encode(sha256(convert_to(payload, 'UTF8')), 'hex')),
      CHECK ((payload::jsonb->>'first')::bigint IS NOT DISTINCT FROM first_block AND
             (payload::jsonb->>'end')::bigint IS NOT DISTINCT FROM end_block)
    );
    CREATE INDEX oft_window_range ON analytics.oft_window (first_block, end_block);
    CREATE TABLE analytics.oft_review (
      data_version text NOT NULL REFERENCES analytics.oft_window(data_version),
      direction text NOT NULL CHECK (direction IN ('outbound', 'inbound')),
      eid bigint NOT NULL CHECK (eid BETWEEN 1 AND 4294967295 AND eid <> 30212),
      chain_id text NOT NULL CHECK (chain_id ~ '^[1-9][0-9]*$'),
      peer text NOT NULL CHECK (peer ~ '^0x[0-9a-f]{64}$' AND peer <> ('0x' || repeat('0', 64))),
      local_decimals smallint NOT NULL CHECK (local_decimals BETWEEN 0 AND 255),
      shared_decimals smallint NOT NULL CHECK (shared_decimals BETWEEN 0 AND local_decimals),
      sample_tx text NOT NULL CHECK (sample_tx ~ '^0x[0-9a-f]{64}$'),
      evidence text NOT NULL CHECK (evidence ~ '^[0-9a-f]{64}$'),
      PRIMARY KEY (data_version, direction, eid)
    );
    GRANT SELECT, INSERT ON analytics.oft_window TO analytics_indexer;
    GRANT SELECT ON analytics.oft_window, analytics.oft_review TO analytics_http;
  `);
}

export function down(pgm) {
  pgm.sql('DROP TABLE analytics.oft_review, analytics.oft_window');
}
