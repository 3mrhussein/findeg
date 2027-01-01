CREATE SCHEMA IF NOT EXISTS "partners";
--> statement-breakpoint
CREATE TABLE "partners"."business_partners" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(120) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_ar" varchar(255) NOT NULL,
	"status" varchar(20) DEFAULT 'onboarding' NOT NULL,
	"authorization_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "business_partners_code_unique" UNIQUE("code"),
	CONSTRAINT "ck_business_partners_status" CHECK ("partners"."business_partners"."status" in ('onboarding', 'active', 'suspended', 'closed')),
	CONSTRAINT "ck_business_partners_code_format" CHECK ("partners"."business_partners"."code" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "partners"."partner_access_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_partner_id" integer NOT NULL,
	"membership_id" integer,
	"invitation_id" integer,
	"actor_user_id" integer NOT NULL,
	"actor_kind" varchar(20) NOT NULL,
	"action" varchar(40) NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ck_partner_access_history_actor_kind" CHECK ("partners"."partner_access_history"."actor_kind" in ('staff', 'partner', 'self')),
	CONSTRAINT "ck_partner_access_history_action" CHECK ("partners"."partner_access_history"."action" in ('partner.created', 'partner.updated', 'partner.status_changed', 'invitation.issued', 'invitation.resent', 'invitation.revoked', 'membership.accepted', 'membership.roles_changed', 'membership.suspended', 'membership.reactivated', 'membership.ended', 'membership.left'))
);
--> statement-breakpoint
CREATE TABLE "partners"."partner_invitation_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"invitation_id" integer NOT NULL,
	"token_digest" varchar(64) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "partner_invitation_tokens_token_digest_unique" UNIQUE("token_digest")
);
--> statement-breakpoint
CREATE TABLE "partners"."partner_invitations" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_partner_id" integer NOT NULL,
	"email" varchar(255) NOT NULL,
	"roles" text[] NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"invited_by_user_id" integer NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ck_partner_invitations_status" CHECK ("partners"."partner_invitations"."status" in ('pending', 'accepted', 'revoked')),
	CONSTRAINT "ck_partner_invitations_roles" CHECK (cardinality("partners"."partner_invitations"."roles") > 0 and "partners"."partner_invitations"."roles" <@ array['partner-administrator', 'list-manager', 'collection-staff', 'report-viewer']::text[])
);
--> statement-breakpoint
CREATE TABLE "partners"."partner_memberships" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_partner_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"invitation_id" integer NOT NULL,
	"roles" text[] NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"authorization_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "partner_memberships_invitation_id_unique" UNIQUE("invitation_id"),
	CONSTRAINT "ck_partner_memberships_status" CHECK ("partners"."partner_memberships"."status" in ('active', 'suspended', 'ended')),
	CONSTRAINT "ck_partner_memberships_roles" CHECK (cardinality("partners"."partner_memberships"."roles") > 0 and "partners"."partner_memberships"."roles" <@ array['partner-administrator', 'list-manager', 'collection-staff', 'report-viewer']::text[])
);
--> statement-breakpoint
ALTER TABLE "partners"."partner_access_history" ADD CONSTRAINT "partner_access_history_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners"."partner_access_history" ADD CONSTRAINT "partner_access_history_membership_id_partner_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "partners"."partner_memberships"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners"."partner_access_history" ADD CONSTRAINT "partner_access_history_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "partners"."partner_invitations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners"."partner_invitation_tokens" ADD CONSTRAINT "partner_invitation_tokens_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "partners"."partner_invitations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners"."partner_invitations" ADD CONSTRAINT "partner_invitations_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners"."partner_memberships" ADD CONSTRAINT "partner_memberships_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "partners"."partner_memberships" ADD CONSTRAINT "partner_memberships_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "partners"."partner_invitations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_partner_access_history_partner" ON "partners"."partner_access_history" USING btree ("business_partner_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partner_invitations_pending" ON "partners"."partner_invitations" USING btree ("business_partner_id","email") WHERE "partners"."partner_invitations"."status" = 'pending';
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partner_memberships_current" ON "partners"."partner_memberships" USING btree ("business_partner_id","user_id") WHERE "partners"."partner_memberships"."status" <> 'ended';
--> statement-breakpoint
CREATE FUNCTION "partners"."reject_partner_access_history_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'partners.partner_access_history is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "partner_access_history_append_only"
  BEFORE UPDATE OR DELETE ON "partners"."partner_access_history"
  FOR EACH ROW EXECUTE FUNCTION "partners"."reject_partner_access_history_change"();
