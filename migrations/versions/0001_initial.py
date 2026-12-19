"""Create normalized fitness accounts, progress and coaching tables."""
from alembic import op
import sqlalchemy as sa

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "accounts",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("email", sa.String(length=254), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("consent_at", sa.DateTime(), nullable=False),
        sa.Column("profile_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("progress_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("conversations_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("email"),
    )
    op.create_table(
        "fitness_profiles",
        sa.Column("account_id", sa.BigInteger(), nullable=False),
        sa.Column("age", sa.Integer(), nullable=False),
        sa.Column("sex", sa.String(length=8), nullable=False),
        sa.Column("height", sa.Float(), nullable=False),
        sa.Column("weight", sa.Float(), nullable=False),
        sa.Column("goal_weight", sa.Float(), nullable=True),
        sa.Column("experience", sa.String(length=24), nullable=False),
        sa.Column("goal", sa.String(length=24), nullable=False),
        sa.Column("frequency", sa.Integer(), nullable=False),
        sa.Column("activity", sa.Float(), nullable=False),
        sa.Column("diet", sa.String(length=500), server_default="", nullable=False),
        sa.CheckConstraint("age BETWEEN 18 AND 100", name="ck_profile_adult_age"),
        sa.CheckConstraint("sex IN ('male', 'female', '')", name="ck_profile_sex"),
        sa.CheckConstraint("height BETWEEN 100 AND 250 AND weight BETWEEN 30 AND 350", name="ck_profile_measurements"),
        sa.CheckConstraint("goal_weight IS NULL OR goal_weight BETWEEN 30 AND 350", name="ck_profile_goal_weight"),
        sa.CheckConstraint("experience IN ('beginner', 'intermediate', 'advanced')", name="ck_profile_experience"),
        sa.CheckConstraint("goal IN ('maintain', 'lose', 'gain', 'strength', 'muscle', 'fitness')", name="ck_profile_goal"),
        sa.CheckConstraint("frequency BETWEEN 0 AND 7", name="ck_profile_frequency"),
        sa.CheckConstraint("activity BETWEEN 1 AND 2.1", name="ck_profile_activity"),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("account_id"),
    )
    op.create_table(
        "sessions",
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("account_id", sa.BigInteger(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("token_hash"),
    )
    op.create_index("ix_sessions_expiry", "sessions", ["expires_at"])
    op.create_index("ix_sessions_account", "sessions", ["account_id"])
    op.create_table(
        "progress_entries",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("account_id", sa.BigInteger(), nullable=False),
        sa.Column("entry_date", sa.Date(), nullable=False),
        sa.Column("weight", sa.Float(), nullable=True),
        sa.Column("calories", sa.Float(), nullable=True),
        sa.Column("protein", sa.Float(), nullable=True),
        sa.Column("workouts", sa.Integer(), server_default="0", nullable=False),
        sa.CheckConstraint("weight IS NULL OR weight BETWEEN 30 AND 350", name="ck_progress_weight"),
        sa.CheckConstraint("calories IS NULL OR calories BETWEEN 0 AND 15000", name="ck_progress_calories"),
        sa.CheckConstraint("protein IS NULL OR protein BETWEEN 0 AND 800", name="ck_progress_protein"),
        sa.CheckConstraint("workouts BETWEEN 0 AND 10", name="ck_progress_workouts"),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("account_id", "entry_date", name="uq_progress_account_day"),
    )
    op.create_index("ix_progress_account_date", "progress_entries", ["account_id", "entry_date"])
    op.create_table(
        "conversations",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("account_id", sa.BigInteger(), nullable=False),
        sa.Column("external_id", sa.String(length=128), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("account_id", "external_id", name="uq_conversation_account_external"),
    )
    op.create_index("ix_conversations_account_updated", "conversations", ["account_id", "updated_at"])
    op.create_table(
        "chat_messages",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("conversation_id", sa.BigInteger(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("CURRENT_TIMESTAMP"), nullable=False),
        sa.CheckConstraint("role IN ('user', 'assistant')", name="ck_message_role"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("conversation_id", "position", name="uq_message_position"),
    )


def downgrade():
    op.drop_table("chat_messages")
    op.drop_index("ix_conversations_account_updated", table_name="conversations")
    op.drop_table("conversations")
    op.drop_index("ix_progress_account_date", table_name="progress_entries")
    op.drop_table("progress_entries")
    op.drop_index("ix_sessions_account", table_name="sessions")
    op.drop_index("ix_sessions_expiry", table_name="sessions")
    op.drop_table("sessions")
    op.drop_table("fitness_profiles")
    op.drop_table("accounts")
