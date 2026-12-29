-- Slice 9 (T909): safe casts for type-aware JSONB comparison in the
-- content API query engine (research R-04). Date/time values in
-- document_versions.data are unvalidated strings; a bad value must yield
-- NULL (no match), never abort the query with a cast error.
CREATE OR REPLACE FUNCTION peggy_try_timestamptz(v text) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
BEGIN
  RETURN v::timestamptz;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION peggy_try_time(v text) RETURNS time
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
BEGIN
  RETURN v::time;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;
