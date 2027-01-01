CREATE SCHEMA IF NOT EXISTS "inventory";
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
ALTER TABLE "inventory"."inventory_balances" ADD CONSTRAINT "inventory_balances_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "inventory"."warehouses"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "inventory"."warehouses"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "inventory"."stock_reservations" ADD CONSTRAINT "stock_reservations_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "inventory"."warehouses"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_inventory_balance" ON "inventory"."inventory_balances" USING btree ("variant_id","warehouse_id");
--> statement-breakpoint
CREATE INDEX "idx_inventory_variant" ON "inventory"."inventory_balances" USING btree ("variant_id");
--> statement-breakpoint
CREATE INDEX "idx_stock_movements_variant" ON "inventory"."stock_movements" USING btree ("variant_id");
--> statement-breakpoint
CREATE INDEX "idx_stock_movements_created" ON "inventory"."stock_movements" USING btree ("created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_stock_movements_order_settlement" ON "inventory"."stock_movements" USING btree ("reference_id","movement_type","variant_id","warehouse_id") WHERE "inventory"."stock_movements"."reference_type" = 'order' AND "inventory"."stock_movements"."movement_type" IN ('consume', 'release');
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_stock_reservation_line" ON "inventory"."stock_reservations" USING btree ("order_id","variant_id","warehouse_id");
--> statement-breakpoint
CREATE INDEX "idx_stock_reservations_balance" ON "inventory"."stock_reservations" USING btree ("variant_id","warehouse_id");
--> statement-breakpoint
CREATE FUNCTION "inventory"."stock_reservation_immutable"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Stock reservations are immutable; settle them with stock movements' USING ERRCODE = '23514';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "stock_reservation_immutable" BEFORE UPDATE OR DELETE ON "inventory"."stock_reservations"
FOR EACH ROW EXECUTE FUNCTION "inventory"."stock_reservation_immutable"();
