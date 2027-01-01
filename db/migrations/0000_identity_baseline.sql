CREATE SCHEMA IF NOT EXISTS "identity";
--> statement-breakpoint
CREATE TYPE "identity"."actor_type" AS ENUM('guest', 'user', 'service');
--> statement-breakpoint
CREATE TYPE "identity"."portal_role" AS ENUM('customer', 'staff');
--> statement-breakpoint
CREATE TABLE "identity"."addresses" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"label" text DEFAULT 'Home' NOT NULL,
	"full_name" text NOT NULL,
	"phone" varchar(20) NOT NULL,
	"city" text NOT NULL,
	"area" text NOT NULL,
	"street" text NOT NULL,
	"building" text,
	"floor" text,
	"apartment" text,
	"notes" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."auth_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"provider" varchar(40) NOT NULL,
	"provider_account_id" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."guest_principals" (
	"id" serial PRIMARY KEY NOT NULL,
	"guest_key" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "guest_principals_guest_key_unique" UNIQUE("guest_key")
);
--> statement-breakpoint
CREATE TABLE "identity"."organization_memberships" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."organizations" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(120) NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "identity"."password_credentials" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL,
	"hash_strategy" varchar(30) DEFAULT 'bcrypt' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."payment_methods" (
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
CREATE TABLE "identity"."permissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(160) NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "permissions_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "identity"."role_permissions" (
	"role_id" integer NOT NULL,
	"permission_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_id_pk" PRIMARY KEY("role_id","permission_id")
);
--> statement-breakpoint
CREATE TABLE "identity"."roles" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(120) NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "roles_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "identity"."user_permissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"permission_id" integer NOT NULL,
	"action" varchar(10) DEFAULT 'grant' NOT NULL,
	"granted_by" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."user_roles" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"role_id" integer NOT NULL,
	"scope" varchar(20) DEFAULT 'global' NOT NULL,
	"organization_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity"."users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" varchar(255) NOT NULL,
	"first_name" text,
	"last_name" text,
	"phone" varchar(20),
	"verified_phone" boolean DEFAULT false NOT NULL,
	"portal_role" "identity"."portal_role" DEFAULT 'customer' NOT NULL,
	"email_verified" timestamp,
	"image" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"authorization_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "identity"."business_partners" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(120) NOT NULL,
	"name_en" varchar(255) NOT NULL,
	"name_ar" varchar(255) NOT NULL,
	"status" varchar(20) DEFAULT 'onboarding' NOT NULL,
	"authorization_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "business_partners_code_unique" UNIQUE("code"),
	CONSTRAINT "ck_business_partners_status" CHECK ("identity"."business_partners"."status" in ('onboarding', 'active', 'suspended', 'closed')),
	CONSTRAINT "ck_business_partners_code_format" CHECK ("identity"."business_partners"."code" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
CREATE TABLE "identity"."partner_access_history" (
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
	CONSTRAINT "ck_partner_access_history_actor_kind" CHECK ("identity"."partner_access_history"."actor_kind" in ('staff', 'partner', 'self')),
	CONSTRAINT "ck_partner_access_history_action" CHECK ("identity"."partner_access_history"."action" in ('partner.created', 'partner.updated', 'partner.status_changed', 'invitation.issued', 'invitation.resent', 'invitation.revoked', 'membership.accepted', 'membership.roles_changed', 'membership.suspended', 'membership.reactivated', 'membership.ended', 'membership.left'))
);
--> statement-breakpoint
CREATE TABLE "identity"."partner_invitation_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"invitation_id" integer NOT NULL,
	"token_digest" varchar(64) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "partner_invitation_tokens_token_digest_unique" UNIQUE("token_digest")
);
--> statement-breakpoint
CREATE TABLE "identity"."partner_invitations" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_partner_id" integer NOT NULL,
	"email" varchar(255) NOT NULL,
	"roles" text[] NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"invited_by_user_id" integer NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ck_partner_invitations_status" CHECK ("identity"."partner_invitations"."status" in ('pending', 'accepted', 'revoked')),
	CONSTRAINT "ck_partner_invitations_roles" CHECK (cardinality("identity"."partner_invitations"."roles") > 0 and "identity"."partner_invitations"."roles" <@ array['partner-administrator', 'list-manager', 'collection-staff', 'report-viewer']::text[])
);
--> statement-breakpoint
CREATE TABLE "identity"."partner_memberships" (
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
	CONSTRAINT "ck_partner_memberships_status" CHECK ("identity"."partner_memberships"."status" in ('active', 'suspended', 'ended')),
	CONSTRAINT "ck_partner_memberships_roles" CHECK (cardinality("identity"."partner_memberships"."roles") > 0 and "identity"."partner_memberships"."roles" <@ array['partner-administrator', 'list-manager', 'collection-staff', 'report-viewer']::text[])
);
--> statement-breakpoint
ALTER TABLE "identity"."addresses" ADD CONSTRAINT "addresses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."organization_memberships" ADD CONSTRAINT "organization_memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "identity"."organizations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."organization_memberships" ADD CONSTRAINT "organization_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."password_credentials" ADD CONSTRAINT "password_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."payment_methods" ADD CONSTRAINT "payment_methods_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "identity"."roles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "identity"."permissions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."user_permissions" ADD CONSTRAINT "user_permissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."user_permissions" ADD CONSTRAINT "user_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "identity"."permissions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."user_permissions" ADD CONSTRAINT "user_permissions_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "identity"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "identity"."roles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."user_roles" ADD CONSTRAINT "user_roles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "identity"."organizations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_access_history" ADD CONSTRAINT "partner_access_history_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "identity"."business_partners"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_access_history" ADD CONSTRAINT "partner_access_history_membership_id_partner_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "identity"."partner_memberships"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_access_history" ADD CONSTRAINT "partner_access_history_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "identity"."partner_invitations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_access_history" ADD CONSTRAINT "partner_access_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_invitation_tokens" ADD CONSTRAINT "partner_invitation_tokens_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "identity"."partner_invitations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_invitations" ADD CONSTRAINT "partner_invitations_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "identity"."business_partners"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_invitations" ADD CONSTRAINT "partner_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_memberships" ADD CONSTRAINT "partner_memberships_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "identity"."business_partners"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_memberships" ADD CONSTRAINT "partner_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "identity"."partner_memberships" ADD CONSTRAINT "partner_memberships_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "identity"."partner_invitations"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_auth_accounts_provider_account" ON "identity"."auth_accounts" USING btree ("provider","provider_account_id");
--> statement-breakpoint
CREATE INDEX "idx_auth_accounts_user_id" ON "identity"."auth_accounts" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_guest_principals_guest_key" ON "identity"."guest_principals" USING btree ("guest_key");
--> statement-breakpoint
CREATE INDEX "idx_guest_principals_guest_key" ON "identity"."guest_principals" USING btree ("guest_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organization_memberships_org_user" ON "identity"."organization_memberships" USING btree ("organization_id","user_id");
--> statement-breakpoint
CREATE INDEX "idx_organization_memberships_user_id" ON "identity"."organization_memberships" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organizations_code" ON "identity"."organizations" USING btree ("code");
--> statement-breakpoint
CREATE INDEX "idx_organizations_code" ON "identity"."organizations" USING btree ("code");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_methods_user_provider" ON "identity"."payment_methods" USING btree ("user_id","provider");
--> statement-breakpoint
CREATE INDEX "idx_payment_methods_user_id" ON "identity"."payment_methods" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_permissions_code" ON "identity"."permissions" USING btree ("code");
--> statement-breakpoint
CREATE INDEX "idx_permissions_code" ON "identity"."permissions" USING btree ("code");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_roles_code" ON "identity"."roles" USING btree ("code");
--> statement-breakpoint
CREATE INDEX "idx_roles_code" ON "identity"."roles" USING btree ("code");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_permissions_user_permission" ON "identity"."user_permissions" USING btree ("user_id","permission_id");
--> statement-breakpoint
CREATE INDEX "idx_user_permissions_user_id" ON "identity"."user_permissions" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_roles_user_role_scope_org" ON "identity"."user_roles" USING btree ("user_id","role_id","scope","organization_id");
--> statement-breakpoint
CREATE INDEX "idx_user_roles_user_id" ON "identity"."user_roles" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "idx_partner_access_history_partner" ON "identity"."partner_access_history" USING btree ("business_partner_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partner_invitations_pending" ON "identity"."partner_invitations" USING btree ("business_partner_id","email") WHERE "identity"."partner_invitations"."status" = 'pending';
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partner_memberships_current" ON "identity"."partner_memberships" USING btree ("business_partner_id","user_id") WHERE "identity"."partner_memberships"."status" <> 'ended';
--> statement-breakpoint
CREATE FUNCTION "identity"."reject_partner_access_history_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'identity.partner_access_history is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "partner_access_history_append_only"
  BEFORE UPDATE OR DELETE ON "identity"."partner_access_history"
  FOR EACH ROW EXECUTE FUNCTION "identity"."reject_partner_access_history_change"();
