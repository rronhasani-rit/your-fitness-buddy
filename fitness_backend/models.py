from datetime import date, datetime

from sqlalchemy import BigInteger, CheckConstraint, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


class Account(Base):
    __tablename__ = "accounts"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(254), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    consent_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    profile_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    progress_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    conversations_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, server_default=func.current_timestamp())
    sessions: Mapped[list["LoginSession"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    progress: Mapped[list["ProgressEntry"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    conversations: Mapped[list["Conversation"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    profile_record: Mapped["FitnessProfile | None"] = relationship(cascade="all, delete-orphan", passive_deletes=True, uselist=False)


class FitnessProfile(Base):
    __tablename__ = "fitness_profiles"
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True)
    age: Mapped[int] = mapped_column(Integer, nullable=False)
    sex: Mapped[str] = mapped_column(String(8), nullable=False)
    height: Mapped[float] = mapped_column(Float, nullable=False)
    weight: Mapped[float] = mapped_column(Float, nullable=False)
    goal_weight: Mapped[float | None] = mapped_column("goal_weight", Float)
    experience: Mapped[str] = mapped_column(String(24), nullable=False)
    goal: Mapped[str] = mapped_column(String(24), nullable=False)
    frequency: Mapped[int] = mapped_column(Integer, nullable=False)
    activity: Mapped[float] = mapped_column(Float, nullable=False)
    diet: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    __table_args__ = (
        CheckConstraint("age BETWEEN 18 AND 100", name="ck_profile_adult_age"),
        CheckConstraint("sex IN ('male', 'female', '')", name="ck_profile_sex"),
        CheckConstraint("height BETWEEN 100 AND 250 AND weight BETWEEN 30 AND 350", name="ck_profile_measurements"),
        CheckConstraint("goal_weight IS NULL OR goal_weight BETWEEN 30 AND 350", name="ck_profile_goal_weight"),
        CheckConstraint("experience IN ('beginner', 'intermediate', 'advanced')", name="ck_profile_experience"),
        CheckConstraint("goal IN ('maintain', 'lose', 'gain', 'strength', 'muscle', 'fitness')", name="ck_profile_goal"),
        CheckConstraint("frequency BETWEEN 0 AND 7", name="ck_profile_frequency"),
        CheckConstraint("activity BETWEEN 1 AND 2.1", name="ck_profile_activity"),
    )


class LoginSession(Base):
    __tablename__ = "sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, server_default=func.current_timestamp())
    __table_args__ = (Index("ix_sessions_expiry", "expires_at"), Index("ix_sessions_account", "account_id"))


class ProgressEntry(Base):
    __tablename__ = "progress_entries"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False)
    entry_date: Mapped[date] = mapped_column(Date, nullable=False)
    weight: Mapped[float | None] = mapped_column(Float)
    calories: Mapped[float | None] = mapped_column(Float)
    protein: Mapped[float | None] = mapped_column(Float)
    workouts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    __table_args__ = (
        UniqueConstraint("account_id", "entry_date", name="uq_progress_account_day"),
        Index("ix_progress_account_date", "account_id", "entry_date"),
        CheckConstraint("weight IS NULL OR weight BETWEEN 30 AND 350", name="ck_progress_weight"),
        CheckConstraint("calories IS NULL OR calories BETWEEN 0 AND 15000", name="ck_progress_calories"),
        CheckConstraint("protein IS NULL OR protein BETWEEN 0 AND 800", name="ck_progress_protein"),
        CheckConstraint("workouts BETWEEN 0 AND 10", name="ck_progress_workouts"),
    )


class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False)
    external_id: Mapped[str] = mapped_column(String(128), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, server_default=func.current_timestamp())
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, server_default=func.current_timestamp(), onupdate=func.current_timestamp())
    messages: Mapped[list["ChatMessage"]] = relationship(order_by="ChatMessage.position", cascade="all, delete-orphan", passive_deletes=True)
    __table_args__ = (UniqueConstraint("account_id", "external_id", name="uq_conversation_account_external"), Index("ix_conversations_account_updated", "account_id", "updated_at"))


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, server_default=func.current_timestamp())
    __table_args__ = (
        UniqueConstraint("conversation_id", "position", name="uq_message_position"),
        CheckConstraint("role IN ('user', 'assistant')", name="ck_message_role"),
    )
