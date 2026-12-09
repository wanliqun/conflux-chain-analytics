export function up(pgm) {
  pgm.sql(`
    -- The table belongs to the single Core mainnet CrossSpaceCall stream.
    CREATE TABLE analytics.cfx_raw_event (
      block_hash text NOT NULL,
      log_index bigint NOT NULL CHECK (log_index >= 0),
      epoch bigint NOT NULL CHECK (epoch >= 0),
      tx_hash text NOT NULL,
      tx_log_index bigint NOT NULL CHECK (tx_log_index >= 0),
      physical_timestamp bigint CHECK (physical_timestamp >= 0),
      raw_log jsonb NOT NULL,
      parse_status text NOT NULL CHECK (parse_status IN ('resolved', 'raw-only', 'unresolved')),
      parse_error text,
      CHECK ((parse_status = 'unresolved') = (parse_error IS NOT NULL)),
      PRIMARY KEY (block_hash, log_index)
    );

    CREATE TABLE analytics.cfx_fact (
      block_hash text NOT NULL,
      log_index bigint NOT NULL,
      event_name text NOT NULL CHECK (event_name IN ('Call', 'Withdraw')),
      amount_drip numeric(78,0) NOT NULL
        CHECK (amount_drip BETWEEN 1 AND 115792089237316195423570985008687907853269984665640564039457584007913129639935),
      source_address text NOT NULL,
      destination_address text NOT NULL,
      pivot_hash text NOT NULL,
      event_timestamp bigint NOT NULL CHECK (event_timestamp >= 0),
      PRIMARY KEY (block_hash, log_index),
      FOREIGN KEY (block_hash, log_index) REFERENCES analytics.cfx_raw_event (block_hash, log_index)
    );

    CREATE TABLE analytics.cfx_checkpoint (
      first_epoch bigint NOT NULL CHECK (first_epoch >= 0),
      last_epoch bigint NOT NULL CHECK (last_epoch >= first_epoch),
      scan_contract jsonb NOT NULL,
      upper_pivot_hash text NOT NULL,
      upper_pivot_timestamp bigint NOT NULL CHECK (upper_pivot_timestamp >= 0),
      next_cursor jsonb,
      scan_completed boolean NOT NULL DEFAULT false,
      PRIMARY KEY (first_epoch, last_epoch)
    );

    CREATE TABLE analytics.cfx_verification (
      first_epoch bigint NOT NULL CHECK (first_epoch >= 0),
      last_epoch bigint NOT NULL CHECK (last_epoch >= first_epoch),
      status text NOT NULL CHECK (status IN ('conflict', 'verified', 'invalidated')),
      utc_from bigint,
      utc_to bigint,
      evidence jsonb NOT NULL,
      CHECK (
        (status = 'conflict' AND utc_from IS NULL AND utc_to IS NULL)
        OR (status IN ('verified', 'invalidated') AND utc_from IS NOT NULL AND utc_to IS NOT NULL AND utc_from < utc_to)
      )
    );

    GRANT SELECT ON analytics.cfx_raw_event, analytics.cfx_fact,
      analytics.cfx_checkpoint, analytics.cfx_verification TO analytics_http;
    GRANT SELECT, INSERT ON analytics.cfx_raw_event, analytics.cfx_fact TO analytics_indexer;
    GRANT SELECT, INSERT ON analytics.cfx_checkpoint, analytics.cfx_verification TO analytics_indexer;
    GRANT UPDATE (next_cursor, scan_completed) ON analytics.cfx_checkpoint TO analytics_indexer;
    GRANT UPDATE (status) ON analytics.cfx_verification TO analytics_indexer;
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE analytics.cfx_verification, analytics.cfx_checkpoint,
      analytics.cfx_fact, analytics.cfx_raw_event;
  `);
}
