import "dotenv/config";

// Point the app's db client at the test database before any app module loads.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.SESSION_SECRET ??= "test-secret-test-secret-test-secret-0123456789";
process.env.APP_URL = "http://localhost:3000";
