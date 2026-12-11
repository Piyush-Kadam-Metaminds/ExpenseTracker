-- Separate database for the API's end-to-end tests, so test runs never touch dev data.
CREATE DATABASE expense_tracker_test OWNER expense;
