-- ============================================================
-- Migration 028: Job location coordinates for the Leaflet map.
-- Adds cached geocode results to jobs_cache so repeated lookups
-- never re-hit Nominatim. geocode_status allowed values:
--   'pending' | 'resolved' | 'not_found'
-- ============================================================

alter table public.jobs_cache
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists geocode_status text default 'pending';
