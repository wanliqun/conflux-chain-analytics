export function up(pgm) {
  pgm.sql(`
    CREATE TABLE analytics.permission_probe (
      id serial PRIMARY KEY,
      value integer NOT NULL,
      writer name NOT NULL DEFAULT current_user
    );
    CREATE TABLE analytics.permission_private (value integer);
    CREATE FUNCTION analytics.permission_private_function() RETURNS integer
      LANGUAGE sql AS 'SELECT 1';
    INSERT INTO analytics.permission_probe (value) VALUES (10);
    GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.permission_probe TO analytics_indexer;
    GRANT USAGE ON SEQUENCE analytics.permission_probe_id_seq TO analytics_indexer;
    GRANT SELECT ON analytics.permission_probe TO analytics_http;
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP FUNCTION analytics.permission_private_function();
    DROP TABLE analytics.permission_private;
    DROP TABLE analytics.permission_probe;
  `);
}
