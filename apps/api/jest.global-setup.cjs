// The database suites skip themselves without this address, which is handy on a
// laptop. In CI a skipped suite would still look green, so stop instead.
module.exports = () => {
  if (process.env.CI && !process.env.TEST_DATABASE_URL) {
    throw new Error(
      'TEST_DATABASE_URL is not set, so the database tests would be skipped. Set it in the CI job.',
    );
  }
};
