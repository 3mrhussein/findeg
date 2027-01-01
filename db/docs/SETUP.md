# Docker Database Setup

This project uses Docker to run a PostgreSQL database for development.

## Quick Start

1. **Start the database:**

   ```bash
   npm run db:start
   ```

2. **Update your `.env.local` file:**

   ```bash
   cp .env.example .env.local
   ```

3. **Apply migrations and seed the database:**

   > **Existing dev databases:** The nine-schema baselines are fresh `CREATE TABLE` migrations and only apply to an empty database. If your local database was created with earlier migrations, run the destructive rebuild from the repository root instead:
   >
   > ```bash
   > pnpm db:rebuild
   > ```
   >
   > (`db:rebuild` runs `docker compose down -v`, starts Postgres, applies migrations, and seeds fixtures.)

   On a clean database:

   ```bash
   pnpm --filter @findeg/db db:setup
   ```

   Or run the steps separately:

   ```bash
   pnpm --filter @findeg/db db:migrate
   pnpm --filter @findeg/db db:seed
   ```

## Managed Schemas (9 Target Bounded-Context Schemas)

The database contains 52 tables across nine Postgres schemas, with one fresh migration baseline per schema and zero cross-schema foreign keys:

- `identity` (12 tables) — users, auth accounts, credentials, organizations, roles, permissions, guest principals, addresses
- `catalog` (14 tables) — brands, categories, collections, attributes, products, variants, images, tags, reviews
- `orders` (6 tables) — orders, order items, order notes, checkout idempotency, guest access requests/codes
- `pricing` (2 tables) — discount rules, list offers
- `payments` (1 table) — payment methods
- `inventory` (4 tables) — warehouses, inventory balances, stock movements, stock reservations
- `partners` (5 tables) — business partners, partner access history, invitations, invitation tokens, memberships
- `school_lists` (3 tables) — partner school profiles, school supply lists, school supply list items
- `platform` (5 tables) — audit log, notifications, outbox, search logs, server logs

Seeding truncates the nine managed application schemas before loading fixtures. After
fixtures are inserted, their serial sequences are synchronized with the highest
stored IDs, so creating a user or catalog item cannot collide with a fixture ID.
Empty tables retain their first generated ID. Schemas outside the application
seed set are untouched. A failed truncate, insert or sequence update makes the
seed command exit unsuccessfully after closing its database connection.

## Available Scripts

- `npm run db:start` - Start the PostgreSQL container
- `npm run db:stop` - Stop the PostgreSQL container
- `npm run db:reset` - Reset the database (⚠️ deletes all data)
- `npm run db:logs` - View database container logs
- `npm run db:studio` - Open Drizzle Studio to browse the database
- `pnpm --filter @findeg/db db:generate` - Generate migration files
- `pnpm --filter @findeg/db db:migrate` - Apply migration baselines
- `pnpm --filter @findeg/db db:seed` - Truncate managed schemas and insert fixtures
- `pnpm --filter @findeg/db db:setup` - Run `db:migrate` followed by `db:seed`

## Database Connection Details

- **Host:** localhost
- **Port:** 5432
- **Database:** findeg_dev
- **User:** findeg_user
- **Password:** findeg_dev_password
- **Connection String:** `postgresql://findeg_user:findeg_dev_password@localhost:5432/findeg_dev`

## Troubleshooting

### Port 5432 already in use

If you have PostgreSQL installed locally, it might be using port 5432. You can either:

1. Stop your local PostgreSQL service
2. Change the port mapping in `docker-compose.yml` (e.g., `5433:5432`)

### Container won't start

Make sure Docker is running:

```bash
docker info
```

### View container status

```bash
docker-compose ps
```

### Access database directly

```bash
docker-compose exec postgres psql -U findeg_user -d findeg_dev
```
