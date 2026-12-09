from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Player(Base):
    __tablename__ = "players"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    avatar_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    title: Mapped[str | None] = mapped_column(String(50), nullable=True)
    ratings_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    games: Mapped[list["Game"]] = relationship(
        back_populates="player",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    sync_archives: Mapped[list["SyncArchive"]] = relationship(
        back_populates="player",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class SyncArchive(Base):
    __tablename__ = "sync_archives"
    __table_args__ = (
        UniqueConstraint(
            "player_id",
            "year",
            "month",
            name="uq_sync_archive_player_year_month",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    player_id: Mapped[int] = mapped_column(
        ForeignKey("players.id", ondelete="CASCADE")
    )
    year: Mapped[int] = mapped_column(Integer)
    month: Mapped[int] = mapped_column(Integer)
    etag: Mapped[str | None] = mapped_column(String(255), nullable=True)
    game_count: Mapped[int] = mapped_column(Integer, default=0)
    is_complete: Mapped[bool] = mapped_column(Boolean, default=False)
    synced_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow
    )

    player: Mapped["Player"] = relationship(back_populates="sync_archives")


class Game(Base):
    __tablename__ = "games"
    __table_args__ = (
        UniqueConstraint("player_id", "chesscom_url", name="uq_game_player_url"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    player_id: Mapped[int] = mapped_column(
        ForeignKey("players.id", ondelete="CASCADE")
    )
    chesscom_url: Mapped[str] = mapped_column(String(500), index=True)
    end_time: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True
    )
    time_class: Mapped[str] = mapped_column(String(50), index=True)
    time_control: Mapped[str] = mapped_column(String(50))
    rated: Mapped[bool] = mapped_column(Boolean)
    player_color: Mapped[str] = mapped_column(String(10))
    result: Mapped[str] = mapped_column(String(10))
    termination: Mapped[str] = mapped_column(String(50))
    player_rating: Mapped[int] = mapped_column(Integer)
    opponent_username: Mapped[str] = mapped_column(String(100))
    opponent_rating: Mapped[int] = mapped_column(Integer)
    eco: Mapped[str | None] = mapped_column(String(10), nullable=True)
    opening_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ply_count: Mapped[int] = mapped_column(Integer)
    pgn: Mapped[str] = mapped_column(Text)
    chesscom_accuracy: Mapped[float | None] = mapped_column(Float, nullable=True)

    player: Mapped["Player"] = relationship(back_populates="games")
    positions: Mapped[list["GamePosition"]] = relationship(
        back_populates="game",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    engine_analysis: Mapped["EngineAnalysis | None"] = relationship(
        back_populates="game",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    puzzles: Mapped[list["PersonalPuzzle"]] = relationship(
        back_populates="game",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class GamePosition(Base):
    __tablename__ = "game_positions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    game_id: Mapped[int] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE")
    )
    ply: Mapped[int] = mapped_column(Integer)
    fen_key: Mapped[str] = mapped_column(String(255), index=True)
    move_uci: Mapped[str] = mapped_column(String(10))
    move_san: Mapped[str] = mapped_column(String(20))
    clock_remaining_sec: Mapped[float | None] = mapped_column(
        Float, nullable=True
    )
    time_spent_sec: Mapped[float | None] = mapped_column(Float, nullable=True)

    game: Mapped["Game"] = relationship(back_populates="positions")


class EngineAnalysis(Base):
    __tablename__ = "engine_analyses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    game_id: Mapped[int] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE"), unique=True, index=True
    )
    depth: Mapped[int] = mapped_column(Integer, default=14)
    engine_version: Mapped[str] = mapped_column(String(120), default="stockfish")
    evals_json: Mapped[str] = mapped_column(Text)
    acpl: Mapped[float] = mapped_column(Float, default=0.0)
    accuracy: Mapped[float | None] = mapped_column(Float, nullable=True)
    opening_acpl: Mapped[float | None] = mapped_column(Float, nullable=True)
    middlegame_acpl: Mapped[float | None] = mapped_column(Float, nullable=True)
    endgame_acpl: Mapped[float | None] = mapped_column(Float, nullable=True)
    blunders: Mapped[int] = mapped_column(Integer, default=0)
    mistakes: Mapped[int] = mapped_column(Integer, default=0)
    inaccuracies: Mapped[int] = mapped_column(Integer, default=0)
    reached_winning: Mapped[bool] = mapped_column(Boolean, default=False)
    reached_losing: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow
    )

    game: Mapped["Game"] = relationship(back_populates="engine_analysis")


class PersonalPuzzle(Base):
    __tablename__ = "personal_puzzles"
    __table_args__ = (
        UniqueConstraint("game_id", "ply", name="uq_personal_puzzle_game_ply"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    player_id: Mapped[int] = mapped_column(
        ForeignKey("players.id", ondelete="CASCADE"), index=True
    )
    game_id: Mapped[int] = mapped_column(
        ForeignKey("games.id", ondelete="CASCADE"), index=True
    )
    ply: Mapped[int] = mapped_column(Integer)
    fen: Mapped[str] = mapped_column(String(255))
    player_color: Mapped[str] = mapped_column(String(10))
    played_move_uci: Mapped[str] = mapped_column(String(10))
    played_move_san: Mapped[str] = mapped_column(String(20))
    best_move_uci: Mapped[str] = mapped_column(String(10))
    best_move_san: Mapped[str] = mapped_column(String(20))
    eval_before_cp: Mapped[int] = mapped_column(Integer)
    eval_after_cp: Mapped[int] = mapped_column(Integer)
    win_prob_drop: Mapped[float] = mapped_column(Float)
    motif: Mapped[str | None] = mapped_column(String(40), nullable=True)
    times_attempted: Mapped[int] = mapped_column(Integer, default=0)
    times_solved: Mapped[int] = mapped_column(Integer, default=0)
    next_review_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, index=True
    )

    game: Mapped["Game"] = relationship(back_populates="puzzles")
