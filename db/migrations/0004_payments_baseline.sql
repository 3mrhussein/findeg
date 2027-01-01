CREATE SCHEMA IF NOT EXISTS "payments";
--> statement-breakpoint
CREATE TABLE "payments"."payment_methods" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"provider" varchar(40) NOT NULL,
	"token_reference" text NOT NULL,
	"display_label" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_methods_user_provider" ON "payments"."payment_methods" USING btree ("user_id","provider");
--> statement-breakpoint
CREATE INDEX "idx_payment_methods_user_id" ON "payments"."payment_methods" USING btree ("user_id");
