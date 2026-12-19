# Your Fitness Buddy service

The fitness API now runs on Python 3.10+ with FastAPI and SQLAlchemy, backed by MySQL 8.0.16+. The database keeps account profiles, daily progress, saved conversations, and chat messages in separate related tables. Password hashes use Argon2id; old Node/SQLite scrypt hashes are accepted during sign-in and upgraded after successful authentication.

## Set up a local MySQL database

Create an empty MySQL database, a restricted runtime user, and a separate migration user. The runtime account needs only data access; the migration account needs schema permissions. For example, run the equivalent of the following in a MySQL administrative session, replacing the example passwords:

```sql
CREATE DATABASE fitness_buddy CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'fitness_app'@'localhost' IDENTIFIED BY 'use-a-long-random-password';
GRANT SELECT, INSERT, UPDATE, DELETE ON fitness_buddy.* TO 'fitness_app'@'localhost';
CREATE USER 'fitness_migrator'@'localhost' IDENTIFIED BY 'another-long-random-password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON fitness_buddy.* TO 'fitness_migrator'@'localhost';
```

Copy `.env.example` to `.env`, set `DATABASE_URL` to the runtime connection string, and keep the file private. Set `MIGRATION_DATABASE_URL` to the migration connection string when applying schema changes. Install dependencies and apply the versioned schema:

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
alembic upgrade head
python run.py
```

The server listens on `http://127.0.0.1:4173` by default. `GET /api/account` can be used as a readiness check. The application does not create or change the database schema at startup; run Alembic migrations as a deliberate deployment step. MySQL check constraints enforce valid profile ranges, daily limits, and message roles in addition to API validation.

## Move existing SQLite fitness accounts

Back up the SQLite database first. Point `DATABASE_URL` at the target MySQL database and run:

```powershell
python migrate_sqlite.py data/fitness.sqlite
```

The importer is restartable and skips accounts already copied. It copies profiles, progress, saved conversations, consent timestamps, and password hashes. It does not copy sessions, so users sign in again. After their first successful login, legacy scrypt password hashes are replaced with Argon2id. The importer never deletes or modifies the SQLite source. Take a MySQL backup before rerunning after any manual target-side changes.

## Configuration and operations

- `DATABASE_URL` is required and must use the `mysql+pymysql://` driver. Use a managed secret in deployment instead of committing `.env`.
- `DB_POOL_SIZE` and `DB_MAX_OVERFLOW` control SQLAlchemy connection pooling. The engine checks stale connections and bounds connection wait time.
- `OPENAI_API_KEY` enables optional AI coaching. Requests use the Responses API with `store: false`; provider retention still follows the OpenAI project's data controls.
- For production, set `NODE_ENV=production` and `APP_ORIGIN` to the exact HTTPS origin. Put the app behind a TLS reverse proxy and keep its port private.
- The current rate limiter is process-local, so run one Python worker per instance. Move limits to shared storage before horizontal scaling.
- Use encrypted MySQL backups and test restores. Account and session rows are linked with cascading foreign keys; deleting an account removes its private profile, progress, sessions, and saved conversations.

## Frontend

The home page loads the existing Your Fitness Buddy interface and its calculator, workout planner, nutrition, progress, profile, and AI coach views. The Python API preserves the `/api/...` contract used by the browser client.

## API compatibility

The service preserves the existing account, registration, login, logout, account deletion, profile, progress, conversation, and coach routes. Protected data remains account-scoped. Profile, progress, and conversation writes retain consent checks and optimistic concurrency through `ETag` / `If-Match`. API responses use `Cache-Control: no-store`; browser requests are restricted to the configured app origin.

## Legacy Node implementation

`server.mjs`, `api-validation.mjs`, and `coach.mjs` remain for historical reference and the old API-only checks. `npm start` launches the Python/MySQL service. Do not use the legacy Node server as the production entry point after migration.
