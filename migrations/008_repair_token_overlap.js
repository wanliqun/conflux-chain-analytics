export function up(pgm) {
  pgm.sql(`
    LOCK TABLE analytics.token_window IN SHARE ROW EXCLUSIVE MODE;
    DO $repair$
    DECLARE
      body text := (SELECT prosrc FROM pg_proc WHERE oid = 'analytics.check_token_overlap()'::regprocedure);
    BEGIN
      IF md5(body) = 'ad9eac9e9fb15380f0b3cca978317ad6' THEN
        body := replace(body, 'WHERE status = ''verified''', 'WHERE status IN (''verified'', ''conflict'')');
        body := replace(body, '        IF (prior.first_epoch', '        IF prior.status = ''conflict'' THEN
          conflicting := true;
          CONTINUE;
        END IF;
        IF (prior.first_epoch');
        IF md5(body) = 'a79262ee90cf303e61e49e27e532f026' THEN
          EXECUTE format('CREATE OR REPLACE FUNCTION analytics.check_token_overlap() RETURNS trigger LANGUAGE plpgsql AS %L', body);
        END IF;
      END IF;
      IF md5(body) IS DISTINCT FROM 'a79262ee90cf303e61e49e27e532f026' OR NOT EXISTS (
        SELECT FROM pg_trigger WHERE tgrelid = 'analytics.token_window'::regclass
          AND tgfoid = 'analytics.check_token_overlap()'::regprocedure
          AND tgname = 'check_token_overlap' AND tgtype = 7 AND tgenabled IN ('O','A') AND tgqual IS NULL
      ) THEN RAISE EXCEPTION 'Unknown migration 006 overlap guard'; END IF;
      IF EXISTS (SELECT FROM analytics.token_window live JOIN analytics.token_window blocked
        ON int8range(live.first_epoch, live.end_epoch) && int8range(blocked.first_epoch, blocked.end_epoch)
        OR int8range(live.utc_from, live.utc_to) && int8range(blocked.utc_from, blocked.utc_to)
        WHERE live.status = 'verified' AND blocked.status = 'conflict') THEN
        RAISE EXCEPTION 'Review verified token windows overlapping historical conflicts before upgrade';
      END IF;
    END $repair$;
  `);
}

export const down = false;
