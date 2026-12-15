export function up(pgm) {
  pgm.sql(`
    CREATE TABLE analytics.token_window (
      data_version text PRIMARY KEY CHECK (data_version ~ '^[0-9a-f]{64}$'),
      utc_from bigint NOT NULL CHECK (utc_from >= 0),
      utc_to bigint NOT NULL CHECK (utc_to > utc_from),
      first_epoch bigint NOT NULL CHECK (first_epoch >= 0),
      end_epoch bigint NOT NULL CHECK (end_epoch >= first_epoch),
      reference text NOT NULL CHECK (length(trim(reference)) > 0),
      evidence jsonb NOT NULL,
      facts jsonb NOT NULL CHECK (jsonb_typeof(facts) = 'array'),
      status text NOT NULL CHECK (status IN ('verified', 'invalidated', 'conflict')),
      EXCLUDE USING gist (int8range(utc_from, utc_to) WITH &&) WHERE (status = 'verified'),
      EXCLUDE USING gist (int8range(first_epoch, end_epoch) WITH &&) WHERE (status = 'verified')
    );
    CREATE TABLE analytics.cfx_call_origin (
      block_hash text NOT NULL,
      log_index bigint NOT NULL,
      tx_hash text NOT NULL,
      tx_log_index bigint NOT NULL,
      epoch bigint NOT NULL,
      origin text NOT NULL CHECK (origin ~ '^core:0x[0-9a-f]{40}$'),
      reference text NOT NULL CHECK (length(trim(reference)) > 0),
      data_version text NOT NULL CHECK (data_version ~ '^[0-9a-f]{64}$'),
      PRIMARY KEY (block_hash, log_index)
    );
    CREATE FUNCTION analytics.protect_cross_space_review() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
      IF TG_TABLE_NAME = 'token_window' THEN
        IF OLD.status = 'verified' AND NEW.status IN ('invalidated', 'conflict')
          AND (to_jsonb(NEW) - 'status') = (to_jsonb(OLD) - 'status') THEN RETURN NEW; END IF;
      END IF;
      RAISE EXCEPTION 'reviewed cross-space evidence is immutable';
    END;
    $$;
    CREATE TRIGGER immutable_token_window BEFORE UPDATE ON analytics.token_window
      FOR EACH ROW EXECUTE FUNCTION analytics.protect_cross_space_review();
    CREATE TRIGGER immutable_cfx_call_origin BEFORE UPDATE ON analytics.cfx_call_origin
      FOR EACH ROW EXECUTE FUNCTION analytics.protect_cross_space_review();
    CREATE TABLE analytics.token_conflict (
      prior_version text NOT NULL REFERENCES analytics.token_window(data_version),
      incoming_version text NOT NULL,
      incoming_evidence jsonb NOT NULL,
      reference text NOT NULL,
      PRIMARY KEY (prior_version, incoming_version)
    );
    CREATE FUNCTION analytics.check_token_overlap() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      prior analytics.token_window%ROWTYPE;
      conflicting boolean := false;
    BEGIN
      IF EXISTS (SELECT 1 FROM analytics.token_conflict WHERE incoming_version = NEW.data_version) THEN
        RETURN NULL;
      END IF;
      FOR prior IN SELECT * FROM analytics.token_window WHERE status IN ('verified', 'conflict')
        AND data_version <> NEW.data_version AND (
          int8range(first_epoch, end_epoch) && int8range(NEW.first_epoch, NEW.end_epoch)
          OR int8range(utc_from, utc_to) && int8range(NEW.utc_from, NEW.utc_to))
        ORDER BY utc_from FOR UPDATE
      LOOP
        IF prior.status = 'conflict' THEN
          conflicting := true;
          CONTINUE;
        END IF;
        IF (prior.first_epoch = NEW.first_epoch AND prior.evidence #> '{boundary,lower}' <> NEW.evidence #> '{boundary,lower}')
          OR (prior.end_epoch = NEW.end_epoch AND prior.evidence #> '{boundary,upper}' <> NEW.evidence #> '{boundary,upper}')
          OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(prior.facts) AS existing(fact)
              FULL JOIN jsonb_array_elements(NEW.facts) AS incoming(fact)
              ON existing.fact->>'blockHash' = incoming.fact->>'blockHash'
              AND existing.fact->>'logIndex' = incoming.fact->>'logIndex'
            WHERE (existing.fact IS NULL AND (incoming.fact->>'epoch')::bigint <@ int8range(prior.first_epoch, prior.end_epoch))
               OR (incoming.fact IS NULL AND (existing.fact->>'epoch')::bigint <@ int8range(NEW.first_epoch, NEW.end_epoch))
               OR existing.fact - 'decimals' <> incoming.fact - 'decimals'
               OR existing.fact->>'decimals' <> incoming.fact->>'decimals'
          ) THEN
          INSERT INTO analytics.token_conflict VALUES (prior.data_version, NEW.data_version, NEW.evidence, NEW.reference);
          UPDATE analytics.token_window SET status = 'conflict' WHERE data_version = prior.data_version;
          conflicting := true;
        END IF;
      END LOOP;
      IF conflicting THEN RETURN NULL; END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER check_token_overlap BEFORE INSERT ON analytics.token_window
      FOR EACH ROW EXECUTE FUNCTION analytics.check_token_overlap();
    GRANT SELECT (utc_from, utc_to, first_epoch, end_epoch, reference, facts, data_version, status)
      ON analytics.token_window TO analytics_http;
    GRANT SELECT ON analytics.cfx_call_origin TO analytics_http;
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE analytics.token_conflict, analytics.cfx_call_origin, analytics.token_window;
    DROP FUNCTION analytics.protect_cross_space_review(), analytics.check_token_overlap();
  `);
}
