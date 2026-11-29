-- NammaVoice production schema: PostgreSQL 15+ with PostGIS 3.3+.
--
-- The SQLAlchemy models in app/models.py mirror these tables and are what the
-- SQLite fallback creates. This file is the production DDL: it adds the
-- generated geography column, the GiST index that makes the 30 m duplicate
-- search cheap, and the CHECK constraints that keep the civic rules true at
-- the storage layer rather than only in the application.
--
--   createdb nammavoice
--   psql -d nammavoice -f schema.sql

BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ---------------------------------------------------------------------
-- Enumerated civic vocabulary. Three categories, three departments,
-- five statuses, four languages: no more, enforced by the database.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'civic_category') THEN
        CREATE TYPE civic_category AS ENUM (
            'pothole_road_damage',
            'garbage_overflow',
            'streetlight_failure'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'civic_department') THEN
        CREATE TYPE civic_department AS ENUM (
            'road_infrastructure',
            'sanitation',
            'electrical'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'civic_status') THEN
        CREATE TYPE civic_status AS ENUM (
            'draft_created',
            'submitted_successfully',
            'acknowledgement_received',
            'under_review',
            'resolved'
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'civic_language') THEN
        CREATE TYPE civic_language AS ENUM ('kn', 'te', 'hi', 'en');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'civic_severity') THEN
        CREATE TYPE civic_severity AS ENUM ('low', 'medium', 'high');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'location_source') THEN
        CREATE TYPE location_source AS ENUM (
            'device_gps',
            'citizen_entered',
            'seeded_demo_data',
            'unknown'
        );
    END IF;
END
$$;

-- ---------------------------------------------------------------------
-- Clusters: groups of tickets about one physical problem.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS complaint_clusters (
    id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    category             civic_category   NOT NULL,
    department           civic_department NOT NULL,
    centroid_latitude    DOUBLE PRECISION NOT NULL CHECK (centroid_latitude BETWEEN -90 AND 90),
    centroid_longitude   DOUBLE PRECISION NOT NULL CHECK (centroid_longitude BETWEEN -180 AND 180),
    radius_meters        DOUBLE PRECISION NOT NULL DEFAULT 30 CHECK (radius_meters > 0),
    member_count         INTEGER          NOT NULL DEFAULT 0 CHECK (member_count >= 0),
    primary_complaint_id UUID,
    merged               BOOLEAN          NOT NULL DEFAULT FALSE,
    merged_at            TIMESTAMPTZ,
    merged_by            VARCHAR(120),
    created_at           TIMESTAMPTZ      NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ      NOT NULL DEFAULT now(),

    -- A merge must record who did it and when: the audit trail is the point.
    CONSTRAINT merged_has_provenance CHECK (
        merged = FALSE OR (merged_at IS NOT NULL AND merged_by IS NOT NULL)
    )
);

-- ---------------------------------------------------------------------
-- Complaints.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS complaints (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ticket_id          VARCHAR(32)      NOT NULL UNIQUE,

    category           civic_category   NOT NULL,
    department         civic_department NOT NULL,
    severity           civic_severity   NOT NULL DEFAULT 'medium',

    language           civic_language   NOT NULL DEFAULT 'en',
    is_code_mixed      BOOLEAN          NOT NULL DEFAULT FALSE,
    raw_transcript     TEXT             NOT NULL,
    summary_en         TEXT             NOT NULL,

    latitude           DOUBLE PRECISION CHECK (latitude BETWEEN -90 AND 90),
    longitude          DOUBLE PRECISION CHECK (longitude BETWEEN -180 AND 180),
    location_source    location_source  NOT NULL DEFAULT 'unknown',
    location_text      TEXT,
    ward               VARCHAR(120),

    status             civic_status     NOT NULL DEFAULT 'draft_created',
    status_history     JSONB            NOT NULL DEFAULT '[]'::jsonb,
    submission_channel VARCHAR(120)     NOT NULL
        DEFAULT 'NammaVoice Verified Demo Bridge (Simulated Administrative Updates)',

    cluster_id         UUID REFERENCES complaint_clusters(id) ON DELETE SET NULL,
    is_duplicate_of    UUID REFERENCES complaints(id) ON DELETE SET NULL,

    stt_model          VARCHAR(64),
    agent_model        VARCHAR(96),
    agent_thinking     JSONB            NOT NULL DEFAULT '[]'::jsonb,
    contact_phone      VARCHAR(24),

    created_at         TIMESTAMPTZ      NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ      NOT NULL DEFAULT now(),

    -- The department always follows the category. There is no other mapping.
    CONSTRAINT department_matches_category CHECK (
        (category = 'pothole_road_damage' AND department = 'road_infrastructure')
     OR (category = 'garbage_overflow'    AND department = 'sanitation')
     OR (category = 'streetlight_failure' AND department = 'electrical')
    ),

    -- Coordinates come in pairs, or not at all.
    CONSTRAINT coordinates_complete CHECK (
        (latitude IS NULL AND longitude IS NULL)
     OR (latitude IS NOT NULL AND longitude IS NOT NULL)
    ),

    -- The anti-hallucination rule, in the schema: a stored coordinate must say
    -- where it came from, and a row with no coordinate cannot claim a source.
    CONSTRAINT coordinates_have_provenance CHECK (
        (latitude IS NULL     AND location_source = 'unknown')
     OR (latitude IS NOT NULL AND location_source <> 'unknown')
    ),

    CONSTRAINT not_duplicate_of_self CHECK (is_duplicate_of IS NULL OR is_duplicate_of <> id)
);

ALTER TABLE complaint_clusters
    DROP CONSTRAINT IF EXISTS complaint_clusters_primary_fk;
ALTER TABLE complaint_clusters
    ADD CONSTRAINT complaint_clusters_primary_fk
    FOREIGN KEY (primary_complaint_id) REFERENCES complaints(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------
-- Attachments: the photo or video a citizen sent with a report.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'media_kind') THEN
        CREATE TYPE media_kind AS ENUM ('image', 'video');
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS media_assets (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    complaint_id      UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,

    kind              media_kind   NOT NULL,
    content_type      VARCHAR(64)  NOT NULL,
    byte_size         INTEGER      NOT NULL CHECK (byte_size > 0),
    original_filename VARCHAR(255),

    -- Where the bytes are. "local" is a directory beside the app, "blob" is
    -- an object store; recorded per file so turning a store on later does not
    -- invalidate what came before.
    stored_name       VARCHAR(128) NOT NULL,
    storage           VARCHAR(8)   NOT NULL DEFAULT 'local',
    remote_pathname   VARCHAR(255),

    -- Coordinates read out of the file itself. Kept apart from the ticket
    -- coordinates on purpose: this is where the camera stood, which is not a
    -- claim about where the problem is.
    exif_latitude     DOUBLE PRECISION CHECK (exif_latitude BETWEEN -90 AND 90),
    exif_longitude    DOUBLE PRECISION CHECK (exif_longitude BETWEEN -180 AND 180),
    captured_at       TIMESTAMPTZ,

    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT media_storage_known CHECK (storage IN ('local', 'blob')),
    CONSTRAINT remote_needs_pathname CHECK (storage <> 'blob' OR remote_pathname IS NOT NULL),
    CONSTRAINT exif_coordinates_complete CHECK (
        (exif_latitude IS NULL AND exif_longitude IS NULL)
     OR (exif_latitude IS NOT NULL AND exif_longitude IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS ix_media_complaint ON media_assets (complaint_id);

-- ---------------------------------------------------------------------
-- Geography. The generated column keeps geometry and the plain lat/lon
-- columns in step, so application code can stay ORM-simple while PostGIS
-- answers the radius query.
-- ---------------------------------------------------------------------
ALTER TABLE complaints
    ADD COLUMN IF NOT EXISTS geog GEOGRAPHY(POINT, 4326)
    GENERATED ALWAYS AS (
        CASE
            WHEN latitude IS NOT NULL AND longitude IS NOT NULL
            THEN ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
        END
    ) STORED;

ALTER TABLE complaint_clusters
    ADD COLUMN IF NOT EXISTS centroid_geog GEOGRAPHY(POINT, 4326)
    GENERATED ALWAYS AS (
        ST_SetSRID(ST_MakePoint(centroid_longitude, centroid_latitude), 4326)::geography
    ) STORED;

CREATE INDEX IF NOT EXISTS ix_complaints_geog          ON complaints USING GIST (geog);
CREATE INDEX IF NOT EXISTS ix_clusters_centroid_geog   ON complaint_clusters USING GIST (centroid_geog);
CREATE INDEX IF NOT EXISTS ix_complaints_category      ON complaints (category);
CREATE INDEX IF NOT EXISTS ix_complaints_status        ON complaints (status);
CREATE INDEX IF NOT EXISTS ix_complaints_department    ON complaints (department);
CREATE INDEX IF NOT EXISTS ix_complaints_created_at    ON complaints (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_complaints_cluster       ON complaints (cluster_id);
CREATE INDEX IF NOT EXISTS ix_complaints_cat_created   ON complaints (category, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_complaints_live_geog     ON complaints USING GIST (geog)
    WHERE status <> 'resolved';

-- ---------------------------------------------------------------------
-- updated_at maintenance.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS complaints_touch_updated_at ON complaints;
CREATE TRIGGER complaints_touch_updated_at
    BEFORE UPDATE ON complaints
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

DROP TRIGGER IF EXISTS clusters_touch_updated_at ON complaint_clusters;
CREATE TRIGGER clusters_touch_updated_at
    BEFORE UPDATE ON complaint_clusters
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------------------------------------------------------------------
-- The 30 m duplicate query, as a function so the radius lives in one place.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION find_nearby_complaints(
    p_category      civic_category,
    p_latitude      DOUBLE PRECISION,
    p_longitude     DOUBLE PRECISION,
    p_radius_meters DOUBLE PRECISION DEFAULT 30,
    p_live_only     BOOLEAN DEFAULT TRUE
)
RETURNS TABLE (
    id          UUID,
    ticket_id   VARCHAR(32),
    status      civic_status,
    summary_en  TEXT,
    distance_m  DOUBLE PRECISION
) AS $$
    SELECT c.id,
           c.ticket_id,
           c.status,
           c.summary_en,
           ST_Distance(
               c.geog,
               ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography
           ) AS distance_m
    FROM complaints c
    WHERE c.category = p_category
      AND c.geog IS NOT NULL
      AND (NOT p_live_only OR c.status <> 'resolved')
      AND ST_DWithin(
              c.geog,
              ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography,
              p_radius_meters
          )
    ORDER BY distance_m ASC;
$$ LANGUAGE sql STABLE;

-- ---------------------------------------------------------------------
-- Dashboard view: one row per live problem, duplicates folded away.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW complaint_dashboard AS
SELECT c.id,
       c.ticket_id,
       c.category,
       c.department,
       c.severity,
       c.status,
       c.language,
       c.is_code_mixed,
       c.summary_en,
       c.location_text,
       c.ward,
       c.latitude,
       c.longitude,
       c.location_source,
       c.cluster_id,
       c.submission_channel,
       c.created_at,
       c.updated_at,
       COALESCE(cl.member_count, 1) AS cluster_size,
       COALESCE(cl.merged, FALSE)   AS cluster_merged
FROM complaints c
LEFT JOIN complaint_clusters cl ON cl.id = c.cluster_id
WHERE c.is_duplicate_of IS NULL;

COMMIT;
