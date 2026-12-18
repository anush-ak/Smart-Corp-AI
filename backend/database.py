import socket
import urllib.parse
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker
from backend.config import DATABASE_URL


def get_resolved_db_url(url_str: str) -> str:
    # Normalize postgres:// and postgresql:// to explicit psycopg2 driver for SQLAlchemy 2.x
    if url_str.startswith("postgres://"):
        url_str = url_str.replace("postgres://", "postgresql+psycopg2://", 1)
    elif url_str.startswith("postgresql://"):
        url_str = url_str.replace("postgresql://", "postgresql+psycopg2://", 1)

    parsed = urllib.parse.urlparse(url_str)
    hostname = parsed.hostname

    if hostname and hostname not in ("localhost", "127.0.0.1") and url_str.startswith("postgresql"):
        query_dict = urllib.parse.parse_qs(parsed.query)
        if "hostaddr" not in query_dict:
            # Only fall back to known IPs if DNS resolution itself fails (e.g. restricted local DNS).
            dns_ok = False
            try:
                socket.getaddrinfo(hostname, parsed.port or 5432, type=socket.SOCK_STREAM)
                dns_ok = True
            except Exception:
                dns_ok = False

            if not dns_ok:
                ip = None
                candidate_ips = ["100.52.73.92", "44.218.206.133", "23.23.139.245"]
                for cand in candidate_ips:
                    try:
                        sock = socket.socket()
                        sock.settimeout(2.0)
                        sock.connect((cand, parsed.port or 5432))
                        sock.close()
                        ip = cand
                        break
                    except Exception:
                        continue

                if ip:
                    cleaned_query = {k: v for k, v in query_dict.items() if k != "channel_binding"}
                    cleaned_query["hostaddr"] = [ip]
                    new_query_str = urllib.parse.urlencode(cleaned_query, doseq=True)
                    url_str = urllib.parse.urlunparse(
                        (parsed.scheme, parsed.netloc, parsed.path, parsed.params, new_query_str, parsed.fragment)
                    )

    return url_str


resolved_url = get_resolved_db_url(DATABASE_URL)

engine_kwargs = {"pool_pre_ping": True}
if resolved_url.startswith("sqlite"):
    engine_kwargs["connect_args"] = {"check_same_thread": False}
else:
    engine_kwargs["pool_recycle"] = 240
    engine_kwargs["pool_size"] = 5
    engine_kwargs["max_overflow"] = 10
    engine_kwargs["connect_args"] = {"connect_timeout": 10}

engine = create_engine(resolved_url, **engine_kwargs)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    """Dependency that provides a transactional database session per request."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def run_safe_migrations():
    """
    Safely add newly introduced columns to existing tables in PostgreSQL or SQLite
    without dropping or modifying existing production records.
    """
    is_pg = resolved_url.startswith("postgresql")
    ts_type = "TIMESTAMP WITH TIME ZONE" if is_pg else "DATETIME"

    column_migrations = {
        "users": [
            ("designation", "VARCHAR(120)"),
            ("phone", "VARCHAR(40)"),
            ("bio", "TEXT"),
            ("avatar_filename", "VARCHAR(255)"),
            ("avatar_url", "TEXT"),
            ("last_login", ts_type),
        ],
        "projects": [
            ("department", "VARCHAR(100)"),
            ("owner_id", "INTEGER"),
            ("deadline", ts_type),
            ("budget_hours", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
        ],
        "tasks": [
            ("created_by", "INTEGER"),
            ("completed_at", ts_type),
            ("updated_at", ts_type),
            ("logged_hours", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("subtasks_json", "TEXT DEFAULT '[]'"),
        ],
        "documents": [
            ("access_level", "VARCHAR(50) DEFAULT 'all' NOT NULL"),
            ("description", "TEXT"),
        ],
        "audit_events": [
            ("status", "VARCHAR(30) DEFAULT 'SUCCESS' NOT NULL"),
            ("old_values", "TEXT"),
            ("new_values", "TEXT"),
            ("metadata_json", "TEXT"),
        ],
        "payroll_records": [
            ("lta", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("special_allowance", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("pt_deduction", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("esi_employee", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("esi_employer", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("lwf_deduction", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("employer_pf", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("gratuity_monthly", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("insurance_monthly", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("variable_pay_monthly", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("annual_ctc", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("variable_pay_pct", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("basic_pct", "DOUBLE PRECISION DEFAULT 50.0" if is_pg else "FLOAT DEFAULT 50.0"),
            ("is_metro", "BOOLEAN DEFAULT TRUE"),
            ("pf_capped", "BOOLEAN DEFAULT FALSE"),
            ("total_days", "INTEGER DEFAULT 30"),
            ("paid_days", "INTEGER DEFAULT 30"),
            ("lop_days", "INTEGER DEFAULT 0"),
            ("work_location", "VARCHAR(100) DEFAULT 'Bengaluru'"),
            ("payment_mode", "VARCHAR(60) DEFAULT 'NEFT/IMPS'"),
            ("batch_id", "INTEGER"),
            ("tax_regime", "VARCHAR(20) DEFAULT 'new'"),
        ],
        "employee_compensation_profiles": [
            ("tax_regime", "VARCHAR(20) DEFAULT 'new'"),
            ("sec_80c", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("sec_80d", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
            ("hra_exemption", "DOUBLE PRECISION DEFAULT 0.0" if is_pg else "FLOAT DEFAULT 0.0"),
        ],
    }

    index_statements = [
        'CREATE INDEX IF NOT EXISTS ix_projects_status ON projects (status)',
        'CREATE INDEX IF NOT EXISTS ix_tasks_status ON tasks (status)',
        'CREATE INDEX IF NOT EXISTS ix_tasks_org_status ON tasks (org_id, status)',
        'CREATE INDEX IF NOT EXISTS ix_payroll_records_status ON payroll_records (status)',
    ]

    try:
        if is_pg:
            # Single-query schema inspection avoids per-table reflection round-trips on Neon
            with engine.begin() as conn:
                rows = conn.execute(
                    text(
                        "SELECT table_name, column_name "
                        "FROM information_schema.columns "
                        "WHERE table_schema = 'public'"
                    )
                ).fetchall()
                cols_by_table = {}
                for tbl, col in rows:
                    cols_by_table.setdefault(tbl, set()).add(col)

                for table, cols in column_migrations.items():
                    if table not in cols_by_table:
                        continue
                    existing_cols = cols_by_table[table]
                    for col_name, col_def in cols:
                        if col_name not in existing_cols:
                            conn.execute(text(f'ALTER TABLE "{table}" ADD COLUMN IF NOT EXISTS {col_name} {col_def}'))
                            print(f"Safe migration: added column {table}.{col_name}")

                for idx_sql in index_statements:
                    conn.execute(text(idx_sql))
        else:
            inspector = inspect(engine)
            existing_tables = set(inspector.get_table_names())
            with engine.begin() as conn:
                for table, cols in column_migrations.items():
                    if table not in existing_tables:
                        continue
                    existing_cols = {c["name"] for c in inspector.get_columns(table)}
                    for col_name, col_def in cols:
                        if col_name not in existing_cols:
                            conn.execute(text(f'ALTER TABLE "{table}" ADD COLUMN {col_name} {col_def}'))
                            print(f"Safe migration: added column {table}.{col_name}")

                for idx_sql in index_statements:
                    conn.execute(text(idx_sql))
    except Exception as mig_err:
        print(f"Safe migration notice: {mig_err}")
