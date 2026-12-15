\set ON_ERROR_STOP on
BEGIN;
GRANT SELECT, MAINTAIN ON analytics.cfx_checkpoint, analytics.cfx_raw_event, analytics.cfx_fact,
  analytics.cfx_verification TO analytics_cross_review;
GRANT INSERT ON analytics.cfx_verification TO analytics_cross_review;
DROP POLICY IF EXISTS cross_review_read ON analytics.cfx_verification;
DROP POLICY IF EXISTS cross_review_insert ON analytics.cfx_verification;
CREATE POLICY cross_review_read ON analytics.cfx_verification FOR SELECT TO analytics_cross_review USING (true);
CREATE POLICY cross_review_insert ON analytics.cfx_verification FOR INSERT TO analytics_cross_review WITH CHECK (status='verified');
GRANT SELECT, INSERT ON analytics.token_window, analytics.token_conflict, analytics.cfx_call_origin TO analytics_cross_review;
GRANT UPDATE (data_version, status) ON analytics.token_window TO analytics_cross_review;
GRANT UPDATE (data_version) ON analytics.cfx_call_origin TO analytics_cross_review;
GRANT SELECT ON analytics.meson_checkpoint, analytics.meson_segment, analytics.meson_event,
  analytics.meson_verification, analytics.meson_live_evidence, analytics.meson_conflict TO analytics_meson_review;
GRANT INSERT ON analytics.meson_verification TO analytics_meson_review;
GRANT SELECT, MAINTAIN ON analytics.oft_window TO analytics_oft_review;
GRANT SELECT, INSERT ON analytics.oft_review TO analytics_oft_review;
COMMIT;
