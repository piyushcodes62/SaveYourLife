/*
# Align schema with frontend TypeScript models & harden defaults
*/

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS daily_water_goal_ml int;

ALTER TABLE daily_logs
  ADD COLUMN IF NOT EXISTS workouts jsonb DEFAULT '[]'::jsonb;
