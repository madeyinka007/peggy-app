-- Slice 9 code review: make datetime comparison independent of the session
-- TimeZone. Values without an explicit offset ("2026-01-01",
-- "2026-01-01T10:00") are read as UTC, matching how the API outputs
-- timestamps; values with Z or ±hh[:mm] keep their offset. STABLE rather
-- than IMMUTABLE because inputs such as 'now' depend on the clock.
CREATE OR REPLACE FUNCTION peggy_try_timestamptz(v text) RETURNS timestamptz
LANGUAGE plpgsql STABLE PARALLEL SAFE AS $$
BEGIN
  -- An offset only counts after a time ("2026-01-01" ends in "-01" too).
  IF v ~* '[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?\s*(z|[+-][0-9]{2}(:?[0-9]{2})?)$' THEN
    RETURN v::timestamptz;
  END IF;
  RETURN v::timestamp AT TIME ZONE 'UTC';
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;
