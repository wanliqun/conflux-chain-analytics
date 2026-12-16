\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SELECT max(last_epoch) FILTER (WHERE scan_completed) AS scanned, count(*) FILTER (WHERE NOT scan_completed) AS pending FROM analytics.cfx_checkpoint;
SELECT status, max(last_epoch), max(utc_to) FROM analytics.cfx_verification GROUP BY status ORDER BY status;
SELECT status, max(end_epoch), max(utc_to) FROM analytics.token_window GROUP BY status ORDER BY status;
SELECT max(epoch) AS latest_origin FROM analytics.cfx_call_origin;
SELECT first_block, next_block, end_block FROM analytics.meson_checkpoint ORDER BY first_block DESC LIMIT 10;
SELECT count(*) AS meson_conflicts FROM analytics.meson_conflict;
SELECT direction, max(end_block) FROM analytics.oft_window LEFT JOIN analytics.oft_review USING (data_version) GROUP BY direction ORDER BY direction;
COMMIT;
