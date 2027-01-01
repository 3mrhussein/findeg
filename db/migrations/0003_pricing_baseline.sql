CREATE SCHEMA IF NOT EXISTS "pricing";
--> statement-breakpoint
CREATE TABLE "pricing"."discount_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"description" text,
	"type" text NOT NULL,
	"value" numeric(10, 2) NOT NULL,
	"min_order_amount" numeric(10, 2) DEFAULT '0',
	"start_date" timestamp,
	"end_date" timestamp,
	"usage_limit" integer,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"per_user_limit" integer DEFAULT 1,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "discount_rules_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "pricing"."list_offers" (
	"list_id" integer PRIMARY KEY NOT NULL,
	"basis_points" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_list_offers_basis_points" CHECK ("pricing"."list_offers"."basis_points" between 0 and 10000),
	CONSTRAINT "ck_list_offers_window" CHECK ("pricing"."list_offers"."ends_at" is null or "pricing"."list_offers"."ends_at" > "pricing"."list_offers"."starts_at")
);
