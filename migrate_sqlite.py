"""Copy legacy Node/SQLite fitness accounts into the configured MySQL database.

Sessions are deliberately not copied. Users must sign in again after migration.
The importer is restartable: an email already copied is skipped.
"""
import argparse
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import select

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env")
from fitness_backend.database import SessionLocal  # noqa: E402
from fitness_backend.models import Account, ChatMessage, Conversation, FitnessProfile, ProgressEntry  # noqa: E402


def parse_json(text, fallback):
    return fallback if text is None else json.loads(text)


def utc_from_milliseconds(value):
    return datetime.fromtimestamp(value / 1000, tz=timezone.utc).replace(tzinfo=None)


def migrate(source: Path):
    if not source.is_file():
        raise SystemExit(f"SQLite source file was not found: {source}")
    sqlite = sqlite3.connect(f"file:{source.resolve().as_posix()}?mode=ro", uri=True)
    sqlite.row_factory = sqlite3.Row
    copied = skipped = 0
    try:
        rows = sqlite.execute("SELECT id, email, password_hash, account_consent_at, profile, progress, conversations FROM accounts ORDER BY id").fetchall()
        with SessionLocal() as db:
            for row in rows:
                if db.scalar(select(Account.id).where(Account.email == row["email"])):
                    skipped += 1
                    continue
                old_progress = parse_json(row["progress"], [])
                old_threads = parse_json(row["conversations"], [])
                old_profile = parse_json(row["profile"], None)
                account = Account(email=row["email"], password_hash=row["password_hash"], consent_at=utc_from_milliseconds(row["account_consent_at"]))
                if old_profile is not None:
                    account.profile_record = FitnessProfile(age=old_profile["age"], sex=old_profile["sex"], height=old_profile["height"], weight=old_profile["weight"], goal_weight=old_profile.get("goalWeight"), experience=old_profile["experience"], goal=old_profile["goal"], frequency=old_profile["frequency"], activity=old_profile["activity"], diet=old_profile.get("diet", ""))
                for item in old_progress:
                    account.progress.append(ProgressEntry(entry_date=datetime.strptime(item["date"], "%Y-%m-%d").date(), weight=item.get("weight"), calories=item.get("calories"), protein=item.get("protein"), workouts=item.get("workouts", 0)))
                for item in old_threads:
                    account.conversations.append(Conversation(external_id=item["id"], title=item["title"], messages=[ChatMessage(position=index, role=message["role"], content=message["content"]) for index, message in enumerate(item.get("messages", []))]))
                db.add(account)
                try:
                    db.commit()
                except Exception:
                    db.rollback()
                    raise
                copied += 1
    finally:
        sqlite.close()
    print(f"Migration finished: {copied} accounts copied, {skipped} already present.")
    print("No session cookies were transferred; users must sign in again.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sqlite_path", nargs="?", default=os.environ.get("DATABASE_PATH", str(ROOT / "data" / "fitness.sqlite")))
    migrate(Path(parser.parse_args().sqlite_path))
