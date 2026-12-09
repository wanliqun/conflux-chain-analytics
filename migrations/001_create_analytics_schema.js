export function up(pgm) {
  // The administrator provisions the namespace so the migrator only needs schema-level DDL.
  pgm.sql(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT FROM pg_namespace
        WHERE nspname = 'analytics' AND nspowner = current_user::regrole
      ) THEN
        RAISE EXCEPTION 'The migration role must own the provisioned analytics schema';
      END IF;
    END
    $$;
  `);
}

export const down = false;
