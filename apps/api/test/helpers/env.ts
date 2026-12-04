/** Test database URLs. Refuses anything that is not clearly a test database, because tests wipe it. */
export function testDatabaseUrls() {
  const app = process.env.TEST_DATABASE_URL;
  const owner = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!app || !owner) {
    throw new Error(
      'Integration tests need TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL (docs/ENVIRONMENT.md).',
    );
  }
  for (const url of [app, owner]) {
    const dbName = new URL(url).pathname.replace(/^\//, '');
    if (!dbName.endsWith('_test')) {
      throw new Error(
        `Refusing to run tests against database "${dbName}": name must end in _test.`,
      );
    }
  }
  return { app, owner };
}
