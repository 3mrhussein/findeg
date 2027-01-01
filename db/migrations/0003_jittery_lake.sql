CREATE TABLE "platform"."synthetic_data_marker" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"seeded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"app_env" text NOT NULL,
	"seed_version" text NOT NULL,
	CONSTRAINT "ck_synthetic_data_marker_singleton" CHECK ("platform"."synthetic_data_marker"."id" = 1),
	CONSTRAINT "ck_synthetic_data_marker_app_env" CHECK ("platform"."synthetic_data_marker"."app_env" in ('local', 'staging'))
);
