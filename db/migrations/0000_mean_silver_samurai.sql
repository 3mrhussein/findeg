CREATE SCHEMA "catalog";
--> statement-breakpoint
CREATE SCHEMA "identity";
--> statement-breakpoint
CREATE SCHEMA "inventory";
--> statement-breakpoint
CREATE SCHEMA "orders";
--> statement-breakpoint
CREATE SCHEMA "partners";
--> statement-breakpoint
CREATE SCHEMA "payments";
--> statement-breakpoint
CREATE SCHEMA "platform";
--> statement-breakpoint
CREATE SCHEMA "pricing";
--> statement-breakpoint
CREATE SCHEMA "school_lists";
--> statement-breakpoint
CREATE TYPE "identity"."actor_type" AS ENUM('guest', 'user', 'service');--> statement-breakpoint
CREATE TYPE "orders"."order_status" AS ENUM('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded');--> statement-breakpoint
CREATE TYPE "orders"."payment_method" AS ENUM('cod', 'card');--> statement-breakpoint
CREATE TYPE "orders"."payment_status" AS ENUM('unpaid', 'paid', 'refunded');--> statement-breakpoint
CREATE TYPE "identity"."portal_role" AS ENUM('customer', 'staff');--> statement-breakpoint
CREATE TABLE "platform"."audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"admin_user_id" integer,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"action" text NOT NULL,
	"old_values" jsonb,
	"new_values" jsonb,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."server_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" varchar(50) NOT NULL,
	"user_id" integer,
	"session_id" varchar(50),
	"method" varchar(10),
	"path" text,
	"status_code" integer,
	"duration" integer,
	"level" varchar(20) DEFAULT 'info' NOT NULL,
	"message" text NOT NULL,
	"metadata" jsonb,
	"user_agent" text,
	"ip_address" varchar(45),
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."search_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"query" text NOT NULL,
	"locale" text NOT NULL,
	"results_count" integer NOT NULL,
	"user_id" integer,
	"session_id" text,
	"clicked_product_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"title_en" text NOT NULL,
	"title_ar" text NOT NULL,
	"body_en" text,
	"body_ar" text,
	"action_url" text,
	"type" text DEFAULT 'system' NOT NULL,
	"is_read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform"."outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_token" text,
	"lease_until" timestamp with time zone,
	"last_error" text,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_outbox_status" CHECK ("platform"."outbox"."status" in ('pending', 'processing', 'delivered', 'exhausted', 'expired'))
);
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
CREATE TABLE "catalog"."brands" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"localized_name" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"localized_description" jsonb,
	"logo_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "brands_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "catalog"."categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"localized_name" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"localized_description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"parent_id" integer,
	"icon" text,
	"path" text DEFAULT '/' NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "categories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "catalog"."collection_tags" (
	"collection_id" integer NOT NULL,
	"tag_id" integer NOT NULL,
	CONSTRAINT "collection_tags_collection_id_tag_id_pk" PRIMARY KEY("collection_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "catalog"."collections" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"localized_title" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"localized_subtitle" jsonb,
	"hero_image_url" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "collections_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "catalog"."products" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text,
	"localized_name" jsonb NOT NULL,
	"localized_description" jsonb NOT NULL,
	"localized_long_description" jsonb NOT NULL,
	"category_id" integer,
	"brand_id" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"rating" numeric(3, 2) DEFAULT '0',
	"reviews_count" integer DEFAULT 0,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "products_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "catalog"."product_variants" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"sku" text NOT NULL,
	"variant_key" text NOT NULL,
	"localized_label" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"base_price" numeric(12, 2) NOT NULL,
	"strike_price" numeric(12, 2),
	"cost_price" numeric(12, 2),
	"weight_grams" integer,
	"barcode" text,
	"media_set" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_sku_unique" UNIQUE("sku")
);
--> statement-breakpoint
CREATE TABLE "catalog"."variant_attributes" (
	"variant_id" integer NOT NULL,
	"attribute_id" integer NOT NULL,
	"value_text" text,
	CONSTRAINT "variant_attributes_variant_id_attribute_id_pk" PRIMARY KEY("variant_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "catalog"."variant_images" (
	"id" serial PRIMARY KEY NOT NULL,
	"variant_id" integer NOT NULL,
	"url" text NOT NULL,
	"alt" text,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog"."attributes" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"data_type" text NOT NULL,
	"unit" text,
	"localized_label" jsonb NOT NULL,
	"enum_values" jsonb,
	"is_filterable" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "attributes_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "catalog"."product_attributes" (
	"product_id" integer NOT NULL,
	"attribute_id" integer NOT NULL,
	"value_text" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "product_attributes_product_id_attribute_id_pk" PRIMARY KEY("product_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "catalog"."product_tags" (
	"product_id" integer NOT NULL,
	"tag_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog"."tags" (
	"id" serial PRIMARY KEY NOT NULL,
	"group" text NOT NULL,
	"key" text NOT NULL,
	"slug" text NOT NULL,
	"icon" text,
	"color" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"scope" text DEFAULT 'catalog' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tags_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "catalog"."review_helpful_votes" (
	"id" serial PRIMARY KEY NOT NULL,
	"review_id" integer NOT NULL,
	"voter_key" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog"."reviews" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"user_id" integer,
	"rating" numeric(2, 1) NOT NULL,
	"comment" text,
	"is_verified_purchase" boolean DEFAULT false,
	"helpful_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'approved',
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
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
CREATE TABLE "school_lists"."partner_school_profiles" (
	"business_partner_id" integer PRIMARY KEY NOT NULL,
	"governorate" text,
	"area" text,
	"school_type" text,
	"academic_system" text,
	"logo_url" text
);
--> statement-breakpoint
CREATE TABLE "school_lists"."school_supply_list_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"list_id" integer NOT NULL,
	"variant_id" integer,
	"exact_item" boolean DEFAULT false NOT NULL,
	"specification" jsonb,
	"required" boolean DEFAULT true NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"localized_label" jsonb NOT NULL,
	"localized_note" jsonb,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"product_name_en_snapshot" text,
	"product_name_ar_snapshot" text,
	"sku_snapshot" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ck_supply_list_item_quantity" CHECK ("school_lists"."school_supply_list_items"."quantity" between 1 and 999)
);
--> statement-breakpoint
CREATE TABLE "school_lists"."school_supply_lists" (
	"id" serial PRIMARY KEY NOT NULL,
	"business_partner_id" integer NOT NULL,
	"grade" text NOT NULL,
	"academic_year" text NOT NULL,
	"localized_title" jsonb NOT NULL,
	"localized_description" jsonb,
	"hero_image_url" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"public_code" text,
	"source_list_id" integer,
	"replaces_list_id" integer,
	"replaced_by_id" integer,
	"published_at" timestamp,
	"archived_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "school_supply_lists_public_code_unique" UNIQUE("public_code"),
	CONSTRAINT "ck_supply_list_status" CHECK ("school_lists"."school_supply_lists"."status" in ('draft', 'published', 'archived')),
	CONSTRAINT "ck_supply_list_publication" CHECK (("school_lists"."school_supply_lists"."status" = 'draft' and "school_lists"."school_supply_lists"."public_code" is null and "school_lists"."school_supply_lists"."published_at" is null and "school_lists"."school_supply_lists"."archived_at" is null)
        or ("school_lists"."school_supply_lists"."status" = 'published' and "school_lists"."school_supply_lists"."public_code" ~ '^[0-9a-f]{32}$' and "school_lists"."school_supply_lists"."public_code" is not null and "school_lists"."school_supply_lists"."published_at" is not null and "school_lists"."school_supply_lists"."archived_at" is null)
        or ("school_lists"."school_supply_lists"."status" = 'archived' and "school_lists"."school_supply_lists"."public_code" ~ '^[0-9a-f]{32}$' and "school_lists"."school_supply_lists"."public_code" is not null and "school_lists"."school_supply_lists"."published_at" is not null and "school_lists"."school_supply_lists"."archived_at" is not null))
);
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
--> statement-breakpoint
CREATE TABLE "orders"."checkout_idempotency" (
	"id" serial PRIMARY KEY NOT NULL,
	"scope" varchar(255) NOT NULL,
	"key" varchar(255) NOT NULL,
	"fingerprint" varchar(64) NOT NULL,
	"order_id" integer,
	"order_reference" text,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders"."guest_access_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders"."guest_access_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "orders"."order_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"product_id" integer,
	"variant_id" integer,
	"school_supply_list_item_id" integer,
	"is_substitute" boolean,
	"quantity" integer NOT NULL,
	"product_name_snapshot" text,
	"product_sku_snapshot" text,
	"variant_sku_snapshot" text,
	"unit_price_snapshot" numeric(10, 2),
	"unit_price" numeric(10, 2) DEFAULT '0' NOT NULL,
	"discount_amount" numeric(10, 2) DEFAULT '0' NOT NULL,
	"line_total" numeric(10, 2) DEFAULT '0' NOT NULL,
	"variant_snapshot" jsonb,
	"total_price" numeric(10, 2) DEFAULT '0' NOT NULL,
	"total_amount" numeric(10, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "ck_order_items_list_attribution" CHECK (("orders"."order_items"."school_supply_list_item_id" is null and "orders"."order_items"."is_substitute" is null)
      or ("orders"."order_items"."school_supply_list_item_id" is not null and "orders"."order_items"."is_substitute" is not null))
);
--> statement-breakpoint
CREATE TABLE "orders"."order_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"author_id" integer,
	"author_name" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders"."orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_reference" text NOT NULL,
	"user_id" integer,
	"guest_email" varchar(255),
	"status" "orders"."order_status" DEFAULT 'pending' NOT NULL,
	"payment_status" "orders"."payment_status" DEFAULT 'unpaid' NOT NULL,
	"subtotal" numeric(10, 2) DEFAULT '0' NOT NULL,
	"shipping_cost" numeric(10, 2) DEFAULT '0',
	"total_amount" numeric(10, 2) NOT NULL,
	"currency" varchar(3) DEFAULT 'EGP' NOT NULL,
	"payment_method" "orders"."payment_method",
	"school_supply_list_id" integer,
	"school_supply_list_public_code" text,
	"school_supply_list_published_at" timestamp,
	"business_partner_id" integer,
	"list_offer_basis_points" integer,
	"discount_total" numeric(10, 2) DEFAULT '0' NOT NULL,
	"shipping_address_snapshot" jsonb,
	"tracking_number" text,
	"admin_notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ck_orders_order_reference" CHECK ("orders"."orders"."order_reference" ~ '^FE-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$'),
	CONSTRAINT "ck_orders_list_attribution" CHECK (("orders"."orders"."school_supply_list_id" is null and "orders"."orders"."school_supply_list_public_code" is null and "orders"."orders"."school_supply_list_published_at" is null and "orders"."orders"."business_partner_id" is null)
        or ("orders"."orders"."school_supply_list_id" is not null and "orders"."orders"."school_supply_list_public_code" is not null and "orders"."orders"."school_supply_list_published_at" is not null and "orders"."orders"."business_partner_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "inventory"."inventory_balances" (
	"id" serial PRIMARY KEY NOT NULL,
	"variant_id" integer NOT NULL,
	"warehouse_id" integer NOT NULL,
	"on_hand" integer DEFAULT 0 NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ck_inventory_balance_reserved" CHECK ("inventory"."inventory_balances"."on_hand" >= "inventory"."inventory_balances"."reserved" AND "inventory"."inventory_balances"."reserved" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"variant_id" integer NOT NULL,
	"warehouse_id" integer NOT NULL,
	"movement_type" text NOT NULL,
	"quantity" integer NOT NULL,
	"reference_type" text,
	"reference_id" text,
	"notes" text,
	"created_by" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_reservations" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"variant_id" integer NOT NULL,
	"warehouse_id" integer NOT NULL,
	"quantity" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ck_stock_reservation_quantity" CHECK ("inventory"."stock_reservations"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "inventory"."warehouses" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "warehouses_code_unique" UNIQUE("code")
);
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
ALTER TABLE "identity"."addresses" ADD CONSTRAINT "addresses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."organization_memberships" ADD CONSTRAINT "organization_memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "identity"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."organization_memberships" ADD CONSTRAINT "organization_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."password_credentials" ADD CONSTRAINT "password_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "identity"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "identity"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_permissions" ADD CONSTRAINT "user_permissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_permissions" ADD CONSTRAINT "user_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "identity"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_permissions" ADD CONSTRAINT "user_permissions_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "identity"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "identity"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity"."user_roles" ADD CONSTRAINT "user_roles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "identity"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."collection_tags" ADD CONSTRAINT "collection_tags_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "catalog"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."collection_tags" ADD CONSTRAINT "collection_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "catalog"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD CONSTRAINT "products_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "catalog"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD CONSTRAINT "products_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "catalog"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."variant_attributes" ADD CONSTRAINT "variant_attributes_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."variant_attributes" ADD CONSTRAINT "variant_attributes_attribute_id_attributes_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "catalog"."attributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."variant_images" ADD CONSTRAINT "variant_images_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."product_attributes" ADD CONSTRAINT "product_attributes_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."product_attributes" ADD CONSTRAINT "product_attributes_attribute_id_attributes_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "catalog"."attributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."product_tags" ADD CONSTRAINT "product_tags_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."product_tags" ADD CONSTRAINT "product_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "catalog"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."review_helpful_votes" ADD CONSTRAINT "review_helpful_votes_review_id_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "catalog"."reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."reviews" ADD CONSTRAINT "reviews_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."reviews" ADD CONSTRAINT "reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_access_history" ADD CONSTRAINT "partner_access_history_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_access_history" ADD CONSTRAINT "partner_access_history_membership_id_partner_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "partners"."partner_memberships"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_access_history" ADD CONSTRAINT "partner_access_history_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "partners"."partner_invitations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_access_history" ADD CONSTRAINT "partner_access_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_invitation_tokens" ADD CONSTRAINT "partner_invitation_tokens_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "partners"."partner_invitations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_invitations" ADD CONSTRAINT "partner_invitations_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_invitations" ADD CONSTRAINT "partner_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_memberships" ADD CONSTRAINT "partner_memberships_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_memberships" ADD CONSTRAINT "partner_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners"."partner_memberships" ADD CONSTRAINT "partner_memberships_invitation_id_partner_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "partners"."partner_invitations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_lists"."partner_school_profiles" ADD CONSTRAINT "partner_school_profiles_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_lists"."school_supply_list_items" ADD CONSTRAINT "school_supply_list_items_list_id_school_supply_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "school_lists"."school_supply_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_lists"."school_supply_list_items" ADD CONSTRAINT "school_supply_list_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_lists"."school_supply_lists" ADD CONSTRAINT "school_supply_lists_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_lists"."school_supply_lists" ADD CONSTRAINT "school_supply_lists_source_list_id_school_supply_lists_id_fk" FOREIGN KEY ("source_list_id") REFERENCES "school_lists"."school_supply_lists"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_lists"."school_supply_lists" ADD CONSTRAINT "school_supply_lists_replaces_list_id_school_supply_lists_id_fk" FOREIGN KEY ("replaces_list_id") REFERENCES "school_lists"."school_supply_lists"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "school_lists"."school_supply_lists" ADD CONSTRAINT "school_supply_lists_replaced_by_id_school_supply_lists_id_fk" FOREIGN KEY ("replaced_by_id") REFERENCES "school_lists"."school_supply_lists"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing"."list_offers" ADD CONSTRAINT "list_offers_list_id_school_supply_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "school_lists"."school_supply_lists"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."checkout_idempotency" ADD CONSTRAINT "checkout_idempotency_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "orders"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."guest_access_codes" ADD CONSTRAINT "guest_access_codes_request_id_guest_access_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "orders"."guest_access_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."guest_access_requests" ADD CONSTRAINT "guest_access_requests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "orders"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "orders"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalog"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD CONSTRAINT "order_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD CONSTRAINT "order_items_school_supply_list_item_id_school_supply_list_items_id_fk" FOREIGN KEY ("school_supply_list_item_id") REFERENCES "school_lists"."school_supply_list_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."order_notes" ADD CONSTRAINT "order_notes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "orders"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."order_notes" ADD CONSTRAINT "order_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."orders" ADD CONSTRAINT "orders_school_supply_list_id_school_supply_lists_id_fk" FOREIGN KEY ("school_supply_list_id") REFERENCES "school_lists"."school_supply_lists"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."orders" ADD CONSTRAINT "orders_business_partner_id_business_partners_id_fk" FOREIGN KEY ("business_partner_id") REFERENCES "partners"."business_partners"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."inventory_balances" ADD CONSTRAINT "inventory_balances_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."inventory_balances" ADD CONSTRAINT "inventory_balances_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "inventory"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "inventory"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_reservations" ADD CONSTRAINT "stock_reservations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "orders"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_reservations" ADD CONSTRAINT "stock_reservations_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_reservations" ADD CONSTRAINT "stock_reservations_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "inventory"."warehouses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments"."payment_methods" ADD CONSTRAINT "payment_methods_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "identity"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_user_id_idx" ON "platform"."notifications" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_outbox_due" ON "platform"."outbox" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_auth_accounts_provider_account" ON "identity"."auth_accounts" USING btree ("provider","provider_account_id");--> statement-breakpoint
CREATE INDEX "idx_auth_accounts_user_id" ON "identity"."auth_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_guest_principals_guest_key" ON "identity"."guest_principals" USING btree ("guest_key");--> statement-breakpoint
CREATE INDEX "idx_guest_principals_guest_key" ON "identity"."guest_principals" USING btree ("guest_key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organization_memberships_org_user" ON "identity"."organization_memberships" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX "idx_organization_memberships_user_id" ON "identity"."organization_memberships" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_organizations_code" ON "identity"."organizations" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_organizations_code" ON "identity"."organizations" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_permissions_code" ON "identity"."permissions" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_permissions_code" ON "identity"."permissions" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_roles_code" ON "identity"."roles" USING btree ("code");--> statement-breakpoint
CREATE INDEX "idx_roles_code" ON "identity"."roles" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_permissions_user_permission" ON "identity"."user_permissions" USING btree ("user_id","permission_id");--> statement-breakpoint
CREATE INDEX "idx_user_permissions_user_id" ON "identity"."user_permissions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_roles_user_role_scope_org" ON "identity"."user_roles" USING btree ("user_id","role_id","scope","organization_id");--> statement-breakpoint
CREATE INDEX "idx_user_roles_user_id" ON "identity"."user_roles" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_variant_product_key" ON "catalog"."product_variants" USING btree ("product_id","variant_key");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_variant_product_default" ON "catalog"."product_variants" USING btree ("product_id") WHERE is_default = true;--> statement-breakpoint
CREATE INDEX "idx_variant_product" ON "catalog"."product_variants" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "idx_variant_sku" ON "catalog"."product_variants" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "idx_variant_attr_variant" ON "catalog"."variant_attributes" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "idx_variant_attr_text" ON "catalog"."variant_attributes" USING btree ("attribute_id","value_text");--> statement-breakpoint
CREATE INDEX "idx_variant_images_variant" ON "catalog"."variant_images" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "idx_product_attributes_product" ON "catalog"."product_attributes" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "idx_product_attributes_attr" ON "catalog"."product_attributes" USING btree ("attribute_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_tags_group_key" ON "catalog"."tags" USING btree ("group","key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_review_helpful_votes_review_voter" ON "catalog"."review_helpful_votes" USING btree ("review_id","voter_key");--> statement-breakpoint
CREATE INDEX "idx_partner_access_history_partner" ON "partners"."partner_access_history" USING btree ("business_partner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partner_invitations_pending" ON "partners"."partner_invitations" USING btree ("business_partner_id","email") WHERE "partners"."partner_invitations"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_partner_memberships_current" ON "partners"."partner_memberships" USING btree ("business_partner_id","user_id") WHERE "partners"."partner_memberships"."status" <> 'ended';--> statement-breakpoint
CREATE INDEX "idx_supply_list_item_list" ON "school_lists"."school_supply_list_items" USING btree ("list_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_supply_list_published_slot" ON "school_lists"."school_supply_lists" USING btree ("business_partner_id","academic_year","grade") WHERE "school_lists"."school_supply_lists"."status" = 'published';--> statement-breakpoint
CREATE INDEX "idx_supply_list_partner" ON "school_lists"."school_supply_lists" USING btree ("business_partner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_checkout_idempotency_scope_key" ON "orders"."checkout_idempotency" USING btree ("scope","key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_guest_access_codes_request_hash" ON "orders"."guest_access_codes" USING btree ("request_id","code_hash");--> statement-breakpoint
CREATE INDEX "idx_guest_access_requests_order" ON "orders"."guest_access_requests" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_order_notes_order_id" ON "orders"."order_notes" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_orders_order_reference" ON "orders"."orders" USING btree ("order_reference");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_inventory_balance" ON "inventory"."inventory_balances" USING btree ("variant_id","warehouse_id");--> statement-breakpoint
CREATE INDEX "idx_inventory_variant" ON "inventory"."inventory_balances" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "idx_stock_movements_variant" ON "inventory"."stock_movements" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "idx_stock_movements_created" ON "inventory"."stock_movements" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_stock_movements_order_settlement" ON "inventory"."stock_movements" USING btree ("reference_id","movement_type","variant_id","warehouse_id") WHERE "inventory"."stock_movements"."reference_type" = 'order' AND "inventory"."stock_movements"."movement_type" IN ('consume', 'release');--> statement-breakpoint
CREATE UNIQUE INDEX "uq_stock_reservation_line" ON "inventory"."stock_reservations" USING btree ("order_id","variant_id","warehouse_id");--> statement-breakpoint
CREATE INDEX "idx_stock_reservations_balance" ON "inventory"."stock_reservations" USING btree ("variant_id","warehouse_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_methods_user_provider" ON "payments"."payment_methods" USING btree ("user_id","provider");--> statement-breakpoint
CREATE INDEX "idx_payment_methods_user_id" ON "payments"."payment_methods" USING btree ("user_id");
--> statement-breakpoint
CREATE FUNCTION "partners"."reject_partner_access_history_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'partners.partner_access_history is append-only';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "partner_access_history_append_only"
  BEFORE UPDATE OR DELETE ON "partners"."partner_access_history"
  FOR EACH ROW EXECUTE FUNCTION "partners"."reject_partner_access_history_change"();--> statement-breakpoint
-- The service gives readable errors; these triggers protect every SQL writer.
CREATE FUNCTION "school_lists"."freeze_supply_list"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'draft' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF NEW.status NOT IN ('draft', 'published') THEN
      RAISE EXCEPTION 'A draft School Supply List must be published before archival' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A published or archived School Supply List cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status', 'replaced_by_id', 'archived_at', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'replaced_by_id', 'archived_at', 'updated_at']) THEN
    RAISE EXCEPTION 'A published or archived School Supply List is frozen' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'published' AND NEW.status = 'archived') THEN
    RAISE EXCEPTION 'School Supply Lists only move from published to archived' USING ERRCODE = '23514';
  END IF;
  -- Once archived, even retirement history cannot be rewritten. updated_at is harmless.
  IF OLD.status = 'archived' AND (NEW.archived_at IS DISTINCT FROM OLD.archived_at OR NEW.replaced_by_id IS DISTINCT FROM OLD.replaced_by_id) THEN
    RAISE EXCEPTION 'An archived School Supply List cannot be changed' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'published' AND (NEW.archived_at IS NOT NULL OR NEW.replaced_by_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Replacement and archival belong to the archive transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "freeze_supply_list" BEFORE UPDATE OR DELETE ON "school_lists"."school_supply_lists"
FOR EACH ROW EXECUTE FUNCTION "school_lists"."freeze_supply_list"();--> statement-breakpoint
CREATE FUNCTION "school_lists"."freeze_supply_list_item"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_list_id integer;
  new_list_id integer;
  parent record;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_list_id := OLD.list_id; END IF;
  IF TG_OP <> 'DELETE' THEN new_list_id := NEW.list_id; END IF;
  -- Lock both parents when moving an item, so neither side can be frozen while
  -- a direct SQL write races publication. INSERT must obey the freeze as well.
  FOR parent IN
    SELECT status FROM "school_lists"."school_supply_lists"
    WHERE id IN (old_list_id, new_list_id) ORDER BY id FOR UPDATE
  LOOP
    IF parent.status <> 'draft' THEN
      RAISE EXCEPTION 'Items of a published or archived School Supply List are frozen' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "freeze_supply_list_item" BEFORE INSERT OR UPDATE OR DELETE ON "school_lists"."school_supply_list_items"
FOR EACH ROW EXECUTE FUNCTION "school_lists"."freeze_supply_list_item"();--> statement-breakpoint
CREATE FUNCTION "inventory"."stock_reservation_immutable"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Stock reservations are immutable; settle them with stock movements' USING ERRCODE = '23514';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "stock_reservation_immutable" BEFORE UPDATE OR DELETE ON "inventory"."stock_reservations"
FOR EACH ROW EXECUTE FUNCTION "inventory"."stock_reservation_immutable"();--> statement-breakpoint
CREATE FUNCTION "orders"."freeze_order_snapshots"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Orders cannot be deleted' USING ERRCODE = '23514';
  END IF;

  v_old := to_jsonb(OLD) - ARRAY['status', 'payment_status', 'tracking_number', 'admin_notes', 'updated_at'];
  v_new := to_jsonb(NEW) - ARRAY['status', 'payment_status', 'tracking_number', 'admin_notes', 'updated_at'];

  IF v_new IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'Order snapshot columns are frozen' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "freeze_order_snapshots" BEFORE UPDATE OR DELETE ON "orders"."orders"
FOR EACH ROW EXECUTE FUNCTION "orders"."freeze_order_snapshots"();--> statement-breakpoint
CREATE FUNCTION "orders"."freeze_order_items"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF to_jsonb(NEW) IS DISTINCT FROM to_jsonb(OLD) THEN
      RAISE EXCEPTION 'Order items are frozen' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Order items cannot be deleted' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "freeze_order_items" BEFORE UPDATE OR DELETE ON "orders"."order_items"
FOR EACH ROW EXECUTE FUNCTION "orders"."freeze_order_items"();
