CREATE TABLE "catalog"."attribute_options" (
	"id" serial PRIMARY KEY NOT NULL,
	"attribute_id" integer NOT NULL,
	"key" text NOT NULL,
	"localized_label" jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog"."category_attributes" (
	"category_id" integer NOT NULL,
	"attribute_id" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_required" boolean DEFAULT false NOT NULL,
	CONSTRAINT "category_attributes_category_id_attribute_id_pk" PRIMARY KEY("category_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "catalog"."search_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"query" text NOT NULL,
	"locale" text NOT NULL,
	"results_count" integer NOT NULL,
	"clicked_product_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform"."search_logs" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "catalog"."product_attributes" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "catalog"."review_helpful_votes" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "catalog"."reviews" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "platform"."search_logs" CASCADE;--> statement-breakpoint
DROP TABLE "catalog"."product_attributes" CASCADE;--> statement-breakpoint
DROP TABLE "catalog"."review_helpful_votes" CASCADE;--> statement-breakpoint
DROP TABLE "catalog"."reviews" CASCADE;--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD COLUMN "tax_category" text;--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD COLUMN "search_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD COLUMN "search_text" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD COLUMN "first_activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog"."product_variants" ADD COLUMN "base_variant_id" integer;--> statement-breakpoint
ALTER TABLE "catalog"."product_variants" ADD COLUMN "base_unit_quantity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog"."product_variants" ADD COLUMN "first_activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalog"."variant_attributes" ADD COLUMN "value_number" numeric;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD COLUMN "stock_variant_id" integer;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD COLUMN "units_per_item" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog"."attribute_options" ADD CONSTRAINT "attribute_options_attribute_id_attributes_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "catalog"."attributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."category_attributes" ADD CONSTRAINT "category_attributes_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "catalog"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."category_attributes" ADD CONSTRAINT "category_attributes_attribute_id_attributes_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "catalog"."attributes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_attribute_options_attr_key" ON "catalog"."attribute_options" USING btree ("attribute_id","key");--> statement-breakpoint
CREATE INDEX "idx_attribute_options_attr" ON "catalog"."attribute_options" USING btree ("attribute_id");--> statement-breakpoint
CREATE INDEX "idx_category_attributes_attr" ON "catalog"."category_attributes" USING btree ("attribute_id");--> statement-breakpoint
ALTER TABLE "catalog"."product_variants" ADD CONSTRAINT "uq_variant_product_id_id" UNIQUE("product_id","id");--> statement-breakpoint
ALTER TABLE "catalog"."product_variants" ADD CONSTRAINT "fk_product_variants_base_same_product" FOREIGN KEY ("product_id","base_variant_id") REFERENCES "catalog"."product_variants"("product_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD CONSTRAINT "order_items_stock_variant_id_product_variants_id_fk" FOREIGN KEY ("stock_variant_id") REFERENCES "catalog"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog"."products" DROP COLUMN "rating";--> statement-breakpoint
ALTER TABLE "catalog"."products" DROP COLUMN "reviews_count";--> statement-breakpoint
ALTER TABLE "catalog"."categories" ADD CONSTRAINT "chk_categories_active_bilingual" CHECK (not "catalog"."categories"."is_active" or (
        btrim(coalesce("catalog"."categories"."localized_name"->>'en', '')) <> ''
        and btrim(coalesce("catalog"."categories"."localized_name"->>'ar', '')) <> ''
        and ((btrim(coalesce("catalog"."categories"."localized_description"->>'en', '')) = '') = (btrim(coalesce("catalog"."categories"."localized_description"->>'ar', '')) = ''))
      ));--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD CONSTRAINT "chk_products_tax_category" CHECK ("catalog"."products"."tax_category" is null or "catalog"."products"."tax_category" in ('standard', 'exempt'));--> statement-breakpoint
ALTER TABLE "catalog"."products" ADD CONSTRAINT "chk_products_active_bilingual" CHECK (not "catalog"."products"."is_active" or (
        "catalog"."products"."slug" is not null and btrim("catalog"."products"."slug") <> ''
        and "catalog"."products"."tax_category" is not null
        and btrim(coalesce("catalog"."products"."localized_name"->>'en', '')) <> ''
        and btrim(coalesce("catalog"."products"."localized_name"->>'ar', '')) <> ''
        and btrim(coalesce("catalog"."products"."localized_description"->>'en', '')) <> ''
        and btrim(coalesce("catalog"."products"."localized_description"->>'ar', '')) <> ''
        and ((btrim(coalesce("catalog"."products"."localized_long_description"->>'en', '')) = '') = (btrim(coalesce("catalog"."products"."localized_long_description"->>'ar', '')) = ''))
      ));--> statement-breakpoint
ALTER TABLE "catalog"."product_variants" ADD CONSTRAINT "chk_product_variants_pack" CHECK ((("catalog"."product_variants"."base_variant_id" is null and "catalog"."product_variants"."base_unit_quantity" = 1) or ("catalog"."product_variants"."base_variant_id" is not null and "catalog"."product_variants"."base_unit_quantity" >= 2)) and ("catalog"."product_variants"."base_variant_id" is null or "catalog"."product_variants"."base_variant_id" <> "catalog"."product_variants"."id"));--> statement-breakpoint
ALTER TABLE "catalog"."attributes" ADD CONSTRAINT "chk_attributes_data_type" CHECK ("catalog"."attributes"."data_type" in ('string', 'number', 'boolean', 'enum'));--> statement-breakpoint
ALTER TABLE "orders"."order_items" ADD CONSTRAINT "ck_order_items_units_per_item" CHECK ("orders"."order_items"."units_per_item" >= 1);