export function up(pgm) {
  pgm.sql(`
    ALTER TABLE analytics.cfx_verification ENABLE ROW LEVEL SECURITY;
    CREATE POLICY cfx_verification_read ON analytics.cfx_verification
      FOR SELECT TO analytics_http, analytics_indexer USING (true);
    CREATE POLICY cfx_verification_conflict ON analytics.cfx_verification
      FOR INSERT TO analytics_indexer WITH CHECK (status = 'conflict');
    CREATE POLICY cfx_verification_invalidate ON analytics.cfx_verification
      FOR UPDATE TO analytics_indexer USING (status = 'verified') WITH CHECK (status = 'invalidated');
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP POLICY cfx_verification_invalidate ON analytics.cfx_verification;
    DROP POLICY cfx_verification_conflict ON analytics.cfx_verification;
    DROP POLICY cfx_verification_read ON analytics.cfx_verification;
    ALTER TABLE analytics.cfx_verification DISABLE ROW LEVEL SECURITY;
  `);
}
