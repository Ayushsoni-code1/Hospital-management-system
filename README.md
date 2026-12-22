# Clinic Management System

A full-stack, role-enforced web application for a single Indian outpatient clinic with multiple doctors, designed to replace paper registers and grow into a multi-department hospital system.

- **Reception Desk (`/reception`)**: Patient intake with keyboard-first registration & autosaved draft, typo-tolerant search (`NEW`/`RETURNING` badges), live waiting-room queue & daily tokens, Next Appointments follow-up list (`A`), external medications/treatments tracking, append-only payments & EMI schedules (`P`), **Medicine Dispense Cashier Counter (`M`)** with stock/batch/expiry tracking & prescription autofill, overdue reminders (`tel:` / `wa.me`), and stamped/signed A4 PDF invoices & credit notes (`B`).
- **Doctor Console (`/doctor`)**: Real-time 4-group queue (`Arriving`, `At the clinic`, `On Hold`, `In consultation`), prior-day flagged review banner, arrival chime, keyboard navigation (`↑`/`↓`, `Enter`, `H`), `<300 ms` hover-prefetched 6-tab patient detail slide-over, vitals, clinical notes with strict doctor-only `privateNote`, prescriptions, treatment plans, follow-up booking, and bill signature opt-in.
- **Case Showcase (`/showcase`, `/showcase/display`)**: Anonymized, written-consent-gated before/after case studies, admin approval & instant consent withdrawal, in-consultation tag gallery, and revocable token-authenticated waiting-room kiosk slideshow.
- **Admin Workspace (`/admin/*`)**: Staff & multi-role user management, clinic branding (logo, stamp) & settings, service price list & medicine stock inventory, payment reversal approvals, daily collection / dues / patient-count reports, and append-only security audit log.

---

## Tech Stack

- **Frontend (`/client`)**: React 19, TypeScript, Vite 8, React Router 7, TanStack Query 5, Tailwind CSS 4, React Hook Form + Zod, i18next (`en` locale, ready for `hi`), Sonner, Socket.IO Client.
- **Backend (`/server`)**: Node.js 22, Express 5, TypeScript, Mongoose 9, Zod 4, Socket.IO 4, Argon2id, JWT (`httpOnly` cookies) + HMAC CSRF, Helmet, Sharp (EXIF stripping & resizing), Puppeteer Core (Chromium A4 PDF) with PDFKit fallback, `@aws-sdk/client-s3` (S3/MinIO) and `@vercel/blob` (Vercel private Blob storage) or local signed-URL disk stub.
- **Database & Storage**: MongoDB 8 (replica set `rs0` for ACID payment/invoice/token/stock transactions); MinIO/S3, private `@vercel/blob` (Vercel), or `MongoMemoryReplSet` + `./uploads` locally without Docker.
- **Testing & Tooling**: Vitest, Supertest, React Testing Library, `mongodb-memory-server`, Playwright E2E, ESLint 10, Prettier.

---

## Quick Start — Docker Compose (Fresh Clone Under 10 Minutes)

Prerequisites: Docker & Docker Compose v2.

1. **Start MongoDB 8 (replica set `rs0`), RustFS (S3-compatible object storage), and the Clinic App:**

   ```bash
   docker compose up -d --build
   ```

   Wait for the `app` healthcheck (`http://localhost:4000/api/health`) to report healthy.

2. **Seed the database (3 users, 30 fake patients, visits, bills, installments, 3 showcase cases):**

   ```bash
   docker compose exec app npm run seed
   ```

   The seed script prints the generated demo passwords **once** in stdout:
   - `admin@clinic.local` (`admin`)
   - `doctor@clinic.local` (`doctor`)
   - `reception@clinic.local` (`receptionist`)

3. **Open the application:**
   - App UI & API: [http://localhost:4000](http://localhost:4000)
   - S3 Object Console (RustFS, optional object browser): [http://localhost:9001](http://localhost:9001) (`minioadmin` / `minioadmin123`)

> To re-print or reset demo passwords in Docker: `docker compose exec -e RESET_DEMO_PASSWORDS=true app npm run seed`

---

## Local Development (Without Docker)

Prerequisites: Node.js 22 LTS and npm 10+.

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Create `.env` from `.env.example`:**

   ```bash
   cp .env.example .env
   ```

   Default `.env.example` runs with `USE_MEMORY_DB=true` (1-node `MongoMemoryReplSet`) and `STORAGE_PROVIDER=local` (`./uploads`), so no external MongoDB or MinIO installation is required.

3. **Start both server (`:4000`) and Vite client (`:5174`):**

   ```bash
   npm run dev
   ```

   In `development` with `USE_MEMORY_DB=true`, the server automatically seeds the 3 demo users (printing their one-time passwords to the server console), 30 patients, visits, invoices/payments/installments, and 3 showcase cases on first boot.

4. **Open [http://localhost:5174](http://localhost:5174)** and sign in with the printed credentials.

---

## Workspace Scripts

| Script              | Description                                                                         |
| ------------------- | ----------------------------------------------------------------------------------- |
| `npm run dev`       | Start Express API (`:4000`) and Vite client (`:5174`) concurrently                  |
| `npm run build`     | Type-check and build both `@clinic/server` (`dist/`) and `@clinic/client` (`dist/`) |
| `npm run lint`      | Run ESLint and Prettier checks across the monorepo                                  |
| `npm run format`    | Auto-format all files with Prettier                                                 |
| `npm run typecheck` | Run `tsc --noEmit` on both `/server` and `/client`                                  |
| `npm test`          | Run all Vitest server API/unit tests and client RTL tests                           |
| `npm run test:e2e`  | Run Playwright end-to-end tests against the real full-stack server                  |
| `npm run seed`      | Run idempotent demo seed (`server/run-seed.mjs`)                                    |

---

## Environment Variables

All server configuration is validated at startup with Zod (`server/src/config/env.ts`).

| Variable                    | Default / Required                  | Purpose                                                                            |
| --------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------- |
| `NODE_ENV`                  | `development`                       | `development` \| `test` \| `production`                                            |
| `PORT`                      | `4000`                              | HTTP + Socket.IO listen port                                                       |
| `TZ`                        | `Asia/Kolkata`                      | Clinic timezone for IST day keys, receipts, and FY boundaries                      |
| `CLIENT_ORIGIN`             | `http://localhost:5174`             | Comma-separated CORS/CSP origin allowlist                                          |
| `SERVE_CLIENT`              | auto in prod                        | Serve `client/dist` SPA from Express (`true` / `false`)                            |
| `USE_MEMORY_DB`             | `true`                              | `true` for local `MongoMemoryReplSet` (disallowed in `production`)                 |
| `MONGODB_URI`               | required when `USE_MEMORY_DB=false` | MongoDB replica set URI (e.g. `mongodb://mongo:27017/clinic?replicaSet=rs0`)       |
| `JWT_ACCESS_SECRET`         | **required (≥32 chars)**            | Signs 15-minute access JWTs                                                        |
| `JWT_REFRESH_SECRET`        | **required (≥32 chars)**            | Signs 7-day refresh JWTs                                                           |
| `CSRF_SECRET`               | **required (≥32 chars)**            | Signs double-submit CSRF tokens                                                    |
| `SIGNED_URL_SECRET`         | **required (≥32 chars)**            | Signs expiring `/api/files/signed/:token` URLs                                     |
| `COOKIE_SECURE`             | `true` in prod / `false` in dev     | Set `false` only for local HTTP Docker demos                                       |
| `IDLE_TIMEOUT_MINUTES`      | `30`                                | Server-side session idle expiry                                                    |
| `STORAGE_PROVIDER`          | `local`                             | `local` (disk stub), `s3` (AWS S3 / MinIO), or `vercel_blob` (private Vercel Blob) |
| `BLOB_READ_WRITE_TOKEN`     | required if `vercel_blob`           | Vercel Blob read/write token (auto-selects `vercel_blob` when set on Vercel)       |
| `STORAGE_LOCAL_DIR`         | `./uploads`                         | Directory when `STORAGE_PROVIDER=local`                                            |
| `S3_ENDPOINT`               | optional                            | Custom S3 endpoint (e.g. `http://minio:9000`)                                      |
| `S3_REGION`                 | `ap-south-1`                        | S3 region                                                                          |
| `S3_BUCKET`                 | required if `s3`                    | Target S3/MinIO bucket name                                                        |
| `S3_ACCESS_KEY_ID`          | required if `s3`                    | S3 access key                                                                      |
| `S3_SECRET_ACCESS_KEY`      | required if `s3`                    | S3 secret key                                                                      |
| `S3_FORCE_PATH_STYLE`       | `true`                              | Path-style URLs for MinIO compatibility                                            |
| `PDF_ENGINE`                | optional                            | Set `pdfkit` to force PDFKit instead of Puppeteer/Chromium                         |
| `PUPPETEER_EXECUTABLE_PATH` | optional                            | Path to Chromium/Chrome binary (set `/usr/bin/chromium` in Docker)                 |
| `LOG_LEVEL`                 | `info`                              | `debug` \| `info` \| `warn` \| `error`                                             |

---

## Architecture & Repository Layout

```text
/
├── client/                  # React + Vite + Tailwind CSS + TanStack Query SPA
│   ├── src/
│   │   ├── components/ui/   # Accessible UI primitives (Button, Card, Input, Badge, Alert, Label)
│   │   ├── features/        # Domain modules: auth, reception, patients, visits, doctor, billing, showcase, admin, layout
│   │   ├── hooks/           # Debounced values & Socket.IO real-time queue subscription
│   │   ├── i18n/            # i18next setup & locales/en.json
│   │   └── lib/             # API client (CSRF + refresh retry), INR/IST formatters, WebAudio chime
│   └── tests/               # Vitest + React Testing Library specs
├── server/                  # Express 5 + Mongoose 9 + Socket.IO 4 API
│   ├── src/
│   │   ├── config/          # Zod env validation, MongoDB replica set & transactions, RBAC helpers
│   │   ├── middleware/      # Auth, RBAC authorize, CSRF, NoSQL sanitize, upload, rate limit, error handler
│   │   ├── models/          # Mongoose schemas + softDeletePlugin (no hard deletes)
│   │   ├── realtime/        # Socket.IO server & clinic/doctor rooms (queue:snapshot, visit:updated)
│   │   ├── routes/          # Express routers with Zod body/params/query validation
│   │   ├── services/        # Business logic, state machine, billing/EMI transactions, Puppeteer/PDFKit, S3/local storage
│   │   ├── scripts/         # CLI seed entrypoint
│   │   └── utils/           # Integer-paise math & Indian words, IST time/FY utils, PHI-redacting logger
│   └── tests/               # Vitest + Supertest + MongoMemoryReplSet integration tests
├── e2e/                     # Playwright end-to-end specs (5 flows incl. appointments & pharmacy counter)
├── docs/openapi.yaml        # OpenAPI 3.0.3 API specification
├── vercel.json              # Vercel serverless API & static Vite SPA configuration
├── PRIVACY.md               # DPDP Act 2023 compliance posture & assumptions
├── Dockerfile               # Multi-stage Node 22 + Chromium production image
└── docker-compose.yml       # MongoDB 8 RS + MinIO + Clinic App stack
```

---

## Roles & Permissions Matrix

Permissions are strictly enforced on the server (deny-by-default). Users store `roles: Role[]` (supporting multi-role accounts like `["admin", "doctor"]`).

| Capability                                                                | Receptionist |                        Doctor                        |             Admin              | Admin + Doctor |
| ------------------------------------------------------------------------- | :----------: | :--------------------------------------------------: | :----------------------------: | :------------: |
| Patient registration, search, check-in, other medications                 |     Yes      |                      Read/Edit                       |              Yes               |      Yes       |
| Visit status transitions (`Expected` / `Arrived` / `Waiting` / `On Hold`) |     Yes      | `In Consultation` / `Completed` / `Hold` / `Release` |    Desk + `Hold`/`Release`     |      All       |
| Clinical notes (`sharedNotes`, `diagnosis`, `prescription`)               |  No (`403`)  |                Own / Patient history                 | Read shared only (`403` write) |      Full      |
| Doctor-only `ClinicalNote.privateNote`                                    |  **Never**   |                    Own notes only                    |           **Never**            | Own notes only |
| Invoices, payments, installment plans, credit notes                       |     Yes      |               Read-only (`403` write)                |              Yes               |      Yes       |
| Medicine catalog & stock management (`/api/pharmacy/medicines`)           |  Read-only   |                      Read-only                       |              Yes               |      Yes       |
| Medicine dispense cashier counter (`/api/pharmacy/dispenses`)             |     Yes      |              Read-only (`403` checkout)              |              Yes               |      Yes       |
| Approve payment reversals                                                 |  No (`403`)  |                      No (`403`)                      |              Yes               |      Yes       |
| Case showcase drafts & submission                                         |  No (`403`)  |                      Own drafts                      |            View all            | View all + Own |
| Approve showcase / Withdraw consent / Kiosk tokens                        |  No (`403`)  |                      No (`403`)                      |              Yes               |      Yes       |
| Clinic settings, users, price list, reports, audit logs                   |  No (`403`)  |                      No (`403`)                      |              Yes               |      Yes       |
| Hard-delete records                                                       | **Blocked**  |                     **Blocked**                      | **Blocked (soft-delete only)** |  **Blocked**   |

---

## Backup & Restore (MongoDB + Object Storage)

### Automated / Manual MongoDB Backup (`mongodump`)

Because all financial and clinical records reside in MongoDB (replica set `rs0`), use `--oplog` for point-in-time consistent snapshots:

**Docker Compose:**

```bash
mkdir -p backups
docker compose exec -T mongo mongodump --uri="mongodb://localhost:27017/clinic?replicaSet=rs0" --oplog --archive --gzip > backups/clinic-$(date +%Y%m%d-%H%M%S).archive.gz
```

**MongoDB Atlas / External Replica Set:**

```bash
mongodump --uri="$MONGODB_URI" --archive=backups/clinic-backup.archive.gz --gzip
```

### Restoring a Backup (`mongorestore`)

**Docker Compose:**

```bash
cat backups/clinic-YYYYMMDD-HHMMSS.archive.gz | docker compose exec -T mongo mongorestore --uri="mongodb://localhost:27017/?replicaSet=rs0" --archive --gzip --drop
```

> **Important:** Back up your MinIO/S3 bucket (`clinic-files`) alongside MongoDB so `logoKey`, `stampKey`, `signatureKey`, `Attachment.storageKey`, `Invoice.pdfKey`, and `ShowcaseCase.images[].key` remain synchronized.
>
> ```bash
> docker compose exec minio mc mirror local/clinic-files /tmp/s3-backup
> ```
