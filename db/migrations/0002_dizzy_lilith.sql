CREATE TABLE "identity"."sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"realm" text NOT NULL,
	"principal_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "ck_sessions_realm" CHECK ("identity"."sessions"."realm" in ('staff', 'customer'))
);
--> statement-breakpoint
ALTER TABLE "identity"."sessions" ADD CONSTRAINT "sessions_principal_id_users_id_fk" FOREIGN KEY ("principal_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sessions_token_hash" ON "identity"."sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "idx_sessions_principal_realm" ON "identity"."sessions" USING btree ("principal_id","realm");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "identity"."sessions" USING btree ("expires_at");