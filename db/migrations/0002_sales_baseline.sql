CREATE SCHEMA IF NOT EXISTS "sales";
--> statement-breakpoint
CREATE TYPE "sales"."order_status" AS ENUM('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded');
--> statement-breakpoint
CREATE TYPE "sales"."payment_method" AS ENUM('cod', 'card');
--> statement-breakpoint
CREATE TYPE "sales"."payment_status" AS ENUM('unpaid', 'paid', 'refunded');
--> statement-breakpoint
CREATE TABLE "sales"."addresses" (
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
CREATE TABLE "sales"."checkout_idempotency" (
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
CREATE TABLE "sales"."discount_rules" (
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
CREATE TABLE "sales"."guest_access_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."guest_access_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "sales"."order_items" (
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
	CONSTRAINT "ck_order_items_list_attribution" CHECK (("sales"."order_items"."school_supply_list_item_id" is null and "sales"."order_items"."is_substitute" is null)
      or ("sales"."order_items"."school_supply_list_item_id" is not null and "sales"."order_items"."is_substitute" is not null))
);
--> statement-breakpoint
CREATE TABLE "sales"."order_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"author_id" integer,
	"author_name" text NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sales"."orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_reference" text NOT NULL,
	"user_id" integer,
	"guest_email" varchar(255),
	"status" "sales"."order_status" DEFAULT 'pending' NOT NULL,
	"payment_status" "sales"."payment_status" DEFAULT 'unpaid' NOT NULL,
	"subtotal" numeric(10, 2) DEFAULT '0' NOT NULL,
	"shipping_cost" numeric(10, 2) DEFAULT '0',
	"total_amount" numeric(10, 2) NOT NULL,
	"currency" varchar(3) DEFAULT 'EGP' NOT NULL,
	"payment_method" "sales"."payment_method",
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
	CONSTRAINT "ck_orders_order_reference" CHECK ("sales"."orders"."order_reference" ~ '^FE-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$'),
	CONSTRAINT "ck_orders_list_attribution" CHECK (("sales"."orders"."school_supply_list_id" is null and "sales"."orders"."school_supply_list_public_code" is null and "sales"."orders"."school_supply_list_published_at" is null and "sales"."orders"."business_partner_id" is null)
        or ("sales"."orders"."school_supply_list_id" is not null and "sales"."orders"."school_supply_list_public_code" is not null and "sales"."orders"."school_supply_list_published_at" is not null and "sales"."orders"."business_partner_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "sales"."list_offers" (
	"list_id" integer PRIMARY KEY NOT NULL,
	"basis_points" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_list_offers_basis_points" CHECK ("sales"."list_offers"."basis_points" between 0 and 10000),
	CONSTRAINT "ck_list_offers_window" CHECK ("sales"."list_offers"."ends_at" is null or "sales"."list_offers"."ends_at" > "sales"."list_offers"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "sales"."checkout_idempotency" ADD CONSTRAINT "checkout_idempotency_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales"."guest_access_codes" ADD CONSTRAINT "guest_access_codes_request_id_guest_access_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "sales"."guest_access_requests"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales"."guest_access_requests" ADD CONSTRAINT "guest_access_requests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales"."order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sales"."order_notes" ADD CONSTRAINT "order_notes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "sales"."orders"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_checkout_idempotency_scope_key" ON "sales"."checkout_idempotency" USING btree ("scope","key");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_guest_access_codes_request_hash" ON "sales"."guest_access_codes" USING btree ("request_id","code_hash");
--> statement-breakpoint
CREATE INDEX "idx_guest_access_requests_order" ON "sales"."guest_access_requests" USING btree ("order_id","created_at");
--> statement-breakpoint
CREATE INDEX "idx_order_notes_order_id" ON "sales"."order_notes" USING btree ("order_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_orders_order_reference" ON "sales"."orders" USING btree ("order_reference");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "sales"."freeze_order_snapshots"() RETURNS trigger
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
$$;
--> statement-breakpoint
CREATE TRIGGER "freeze_order_snapshots" BEFORE UPDATE OR DELETE ON "sales"."orders"
FOR EACH ROW EXECUTE FUNCTION "sales"."freeze_order_snapshots"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "sales"."freeze_order_items"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);

    IF v_new IS DISTINCT FROM v_old THEN
      RAISE EXCEPTION 'Order items are frozen' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Order items cannot be deleted' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "freeze_order_items" BEFORE UPDATE OR DELETE ON "sales"."order_items"
FOR EACH ROW EXECUTE FUNCTION "sales"."freeze_order_items"();
