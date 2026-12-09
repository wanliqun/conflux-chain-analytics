export function up(pgm) {
  pgm.createSchema('analytics');
}

export function down(pgm) {
  pgm.dropSchema('analytics');
}
