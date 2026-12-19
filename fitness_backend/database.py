import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker


class Base(DeclarativeBase):
    pass


database_url = os.environ.get("DATABASE_URL") or os.environ.get("MIGRATION_DATABASE_URL", "")
if not database_url.startswith("mysql+pymysql://"):
    raise RuntimeError("Set DATABASE_URL to a mysql+pymysql:// connection string.")

engine = create_engine(
    database_url,
    pool_pre_ping=True,
    pool_recycle=1800,
    pool_size=int(os.environ.get("DB_POOL_SIZE", "10")),
    max_overflow=int(os.environ.get("DB_MAX_OVERFLOW", "20")),
    pool_timeout=10,
    connect_args={"charset": "utf8mb4", "connect_timeout": 5},
)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
