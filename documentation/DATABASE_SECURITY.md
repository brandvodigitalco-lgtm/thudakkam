# THUDAKKAM — Database Security

> Status: **Proposed for product-owner review (2026-12-04).** Today only local and CI PostgreSQL 16 exist, with synthetic data. No RDS instance has been created. Backlog: SEC-03 in [SECURITY_BACKLOG](SECURITY_BACKLOG.md).
> **Principle:** a record's presence in the database never grants access to it. Brokers, parents, moderators and administrators reach private candidate data only through the backend's authorisation services (§10, SECURITY_ARCHITECTURE §5).

## 1. Current state

| Control | Today | Evidence |
|---|---|---|
| Schema changes by migration only | Yes | DATABASE_SCHEMA §7; Django migrations |
| ORM-only data access | Yes (convention + ruff `S608`) | `ruff.toml` |
| UUID primary keys (no enumerable IDs) | Yes | `core.models.BaseModel` |
| Passwords hashed with Argon2id; OTPs HMAC-hashed; TOTP secrets encrypted | Yes | `authentication/*`, tests |
| Audit and consent tables append-only | **Application level only** | `core/models.py`, `test_immutability.py` |
| TLS to the database | No (`DATABASE_URL` without `sslmode`) | `config/settings/base.py` |
| Separate migration and application roles | No (one `DATABASE_URL`) | `.env.example` |
| Backups, PITR, restore drills, DB audit logging | Not applicable yet (no managed database) | — |

## 2. Encryption at rest

### 2.1 Storage level (SEC-03.01)

- **Instance:** RDS PostgreSQL 16 encrypted with a customer-managed KMS key per environment. Snapshots, automated backups and read replicas inherit the encryption.
- **Protection:** Multi-AZ in production; deletion protection on; final snapshot on delete; `publicly_accessible = false`.

### 2.2 Application level (SEC-04.03)

Storage encryption protects against lost disks and snapshots, but not against a compromised application or an over-broad query. The most sensitive values are therefore also encrypted by the application:

| Field | Why |
|---|---|
| TOTP secrets (exists) | Would allow MFA bypass |
| Identity document numbers | Identity-verification class (PRIVACY_AND_DATA_PROTECTION §2) |
| Verification provider payloads | Contain document data |
| Broker settlement or bank details (if collected) | Financial class |

How it works:

- A `MultiFernet` key ring: the newest key encrypts, all keys decrypt.
- `rotate_field_keys` re-encrypts in batches, and the old key is retired afterwards.
- Encrypted fields are never used in `WHERE` clauses. Where a lookup is needed (for example duplicate document detection), a separate keyed HMAC "blind index" column is stored.

Phone and email stay unencrypted at the application level. They must be unique and are looked up at every sign-in. They are protected by storage encryption, access control, masking in admin lists and exclusion from logs.

## 3. Transport and connections (SEC-03.02, SEC-03.05)

| Setting | Value |
|---|---|
| RDS parameter `rds.force_ssl` | `1` (the server refuses non-TLS connections) |
| Django `OPTIONS` | `sslmode=verify-full`, `sslrootcert` = AWS RDS CA bundle (path from `DB_SSLROOTCERT`) |
| Production start-up guard | Refuses to start unless `DB_SSLMODE=verify-full` |
| Local development | `sslmode=disable` allowed only when `ENVIRONMENT` is development or test |
| Reachability | Security group `db` accepts 5432 only from `api`, `worker` and `migrate` (CLOUD_INFRASTRUCTURE §8.2); isolated subnets; no public endpoint |
| Per-role limits | `ALTER ROLE thudakkam_app CONNECTION LIMIT …`; `statement_timeout` (e.g. 15 s for app, longer for migrations); `idle_in_transaction_session_timeout` 60 s |
| Django | `CONN_MAX_AGE` with `CONN_HEALTH_CHECKS = True` |
| Pooling | Add RDS Proxy only if load tests (R-02) show connection pressure (paid) |

Redis (ElastiCache) has in-transit encryption plus AUTH token or RBAC user, and uses `rediss://` URLs for the cache, Celery broker and Channels layer.

## 4. Database roles (SEC-03.03)

| Role | Used by | Privileges | Credentials |
|---|---|---|---|
| `thudakkam_owner` | Migration task only (one-off ECS task per deploy) | Owns schema and tables; DDL | Secrets Manager; available only to the `migrate` task role |
| `thudakkam_app` | API, workers | `SELECT, INSERT, UPDATE, DELETE` on application tables; **no** DDL; **no** `UPDATE/DELETE/TRUNCATE` on `audit_logs` and `consent_records` | Secrets Manager; auto-rotated |
| `thudakkam_purge` | Retention job for audit and consent tables only (when D-12 allows purging) | `DELETE` on those two tables with an age condition enforced in the job; its own audit trail | Secrets Manager; used by a dedicated scheduled task |
| `thudakkam_readonly` | Reporting and analytics (aggregates) | `SELECT` on approved reporting views only (no raw private columns) | Secrets Manager |
| RDS master / break-glass | Emergencies only | Full | Sealed in Secrets Manager; use alerts (A-14) and is logged by pgaudit |

Application changes needed (SEC-03.03):

- Settings read `DATABASE_URL` (app) and `MIGRATION_DATABASE_URL` (owner).
- The deploy pipeline runs `migrate` as a separate task with the owner URL.
- A guard refuses `migrate` in staging and production when the connected role is not the owner.

## 5. Grants and DB-level immutability (SEC-03.04)

An idempotent SQL script (`backend/core/sql/grants.sql`, proposed) runs as the owner after every migration:

```sql
-- Illustrative; final script reviewed with the migration task.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO thudakkam_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs, consent_records FROM thudakkam_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO thudakkam_app;
ALTER DEFAULT PRIVILEGES FOR ROLE thudakkam_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO thudakkam_app;
```

- A local PostgreSQL test proves that `UPDATE audit_logs` fails for the app role.
- The application-level guards stay as a second layer.
- This closes SECURITY §6.5.3.

## 6. Backups and recovery (SEC-03.06, SEC-03.07)

### 6.1 Backup design

| Item | Production | Staging |
|---|---|---|
| Automated backups + PITR | 35 days | 7 days |
| AWS Backup plan | Daily + monthly; **vault lock** (backups cannot be deleted early, even by admins) | Daily |
| Copy | To `ap-south-2` (Hyderabad), keeping data in India (SD-5 / D-8) | None |
| Encryption | KMS customer-managed keys; the copy uses a key in the destination region | KMS |
| S3 media | Versioning; replication to `ap-south-2` for media (identity documents are **not** replicated, to keep their footprint minimal) | Versioning |

Targets (SYSTEM_ARCHITECTURE §9): **RPO ≤ 15 minutes, RTO ≤ 4 hours.**

### 6.2 Deletion vs backups

Deleted data disappears from the live database on the schedule in PRIVACY_AND_DATA_PROTECTION §6. Backups containing it expire when their retention ends; backups are never edited. The privacy notice must state the maximum time data can remain in backups, which is the longest backup retention. If an older backup is ever restored, deletions are re-applied from the deletion log before the restored data is used.

### 6.3 Restore drills

| Step | Detail |
|---|---|
| Frequency | First drill before launch (Phase 7), then quarterly |
| Where | Isolated restore VPC or account with no application access and no internet route |
| How | Restore to a point in time; run integrity checks (`pg_amcheck`, row counts, latest audit IDs); measure the time taken |
| Data handling | Restored production data is **never** used for development, testing or analytics. The instance is deleted after the drill |
| Output | Drill report with achieved RPO and RTO, problems and actions, stored in the operations log |

## 7. Database audit logging (SEC-03.08, SEC-10.09)

- Enable the `pgaudit` extension through the parameter group.
- `pgaudit.log = 'ddl, role'` for everyone; `pgaudit.log = 'all'` set per role for `thudakkam_owner`, `thudakkam_purge` and the break-glass role.
- Bind parameters are **not** logged for the app role, so personal data does not leak into logs.
- Logs go to CloudWatch with restricted access and one-year retention.
- Application audit records (`audit_logs`) are exported periodically to an Object-Lock bucket in the log-archive account, so they are tamper-resistant even against a database administrator.

## 8. Migration safety (SEC-03.09)

| Rule | Enforcement |
|---|---|
| Every schema change is a reviewed migration | Existing policy |
| `makemigrations --check` passes (no missing migrations) | CI |
| Destructive operations (`RemoveField`, `DeleteModel`, `RenameField`, `AlterField` that narrows a type, adding NOT NULL without default to a populated table) need a `# migration-safety: reviewed <reason>` marker | CI check (custom script or django-migration-linter) |
| Expand → migrate data → contract over two releases for renames and removals | Review checklist |
| Large tables: create indexes `CONCURRENTLY` (non-atomic migration) | Review checklist |
| Pre-migration snapshot in production | Deploy pipeline step |
| Rollback plan written in the PR for each production migration | PR template |

## 9. SQL injection (SEC-03.11)

- The Django ORM is the default.
- `.raw()`, `.extra()`, `RawSQL` and `cursor.execute()` are allowed only with bound parameters and a `# sql-reviewed` marker. A lint rule (ruff `S608` plus a custom grep in CI) fails on string-formatted SQL.
- Search and filter parameters are validated by serializers (types, enums, ranges) before reaching the ORM. Ordering fields come from allow-lists.
- Fuzz tests on search endpoints (ST-DB-06).

## 10. Authorisation-aware data access (SEC-03.12)

- Every user-facing read goes through a selector that receives the actor: `profiles.selectors.visible_to(actor)`, `interests.selectors.for_user(actor)` and so on.
- Views do not call `Model.objects` for user-facing reads; a test scans view modules.
- Foreign or unknown objects return **404**.
- Delegates (guardians and brokers) go through `core.delegation.authorize_delegate` (SECURITY_ARCHITECTURE §5).
- Staff reads of private fields need a specific permission and a reason string, and write an audit record (SEC-04.07). Having database access in operations is not the same as permission to view personal data.

## 11. Monitoring (SEC-03.13)

| Signal | Alarm |
|---|---|
| CPU, memory, free storage, IOPS, replica lag | Thresholds per environment |
| Connections near the limit | 80% of max |
| Authentication failures (database log) | Any burst |
| Connection from an unexpected client or role (pgaudit / log) | Alert A-14 |
| Long-running transactions | Over 5 min |

Performance Insights and slow-query logs can contain literal values from queries. Access is restricted to the operations role, and retention is kept short (7 days).

## 12. Redis (SEC-03.14)

- No personal data in cache keys. Use hashed or opaque identifiers; today's OTP and throttle keys already follow this.
- Every cache entry has a TTL.
- Separate logical databases or clusters for cache and for the Celery broker. The broker uses the `noeviction` policy.
- TLS and AUTH everywhere outside local development.
- Redis is never exposed outside the application security groups.
