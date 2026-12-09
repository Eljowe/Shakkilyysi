"""Shared pytest fixtures for the chess analyzer backend.

Everything here is fully offline: each test gets its own SQLite database in
``tmp_path`` and the FastAPI app is driven through ``httpx.ASGITransport``
(which does not run the lifespan, so ``init_db``/``chess_analyzer.db`` are
never touched).
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Iterator
from datetime import datetime, timezone

import httpx
import pytest
from httpx import ASGITransport
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

import app.db.models  # noqa: F401  (register ORM models on Base.metadata)
from app.db.models import Game, GamePosition, Player
from app.db.session import Base, get_db
from app.main import app
from app.services.analytics import STARTING_FEN_KEY
from app.services.sync_service import sync_manager

STARTING_FEN = STARTING_FEN_KEY
AFTER_E4_FEN = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -"
AFTER_D4_FEN = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -"

SEED_RATINGS = {"blitz": {"rating": 1560}, "rapid": {"rating": 1555}}

# ---------------------------------------------------------------------------
# Deterministic seed data for the API/analytics tests.
#
# The player "seeduser" plays six games, ordered by end_time:
#
#   G1 2023-11-01 white win  blitz checkmate   B00 King's Pawn Game  vs Alice
#   G2 2023-11-02 black loss blitz resignation C20 King's Pawn Game  vs Bob
#   G3 2023-11-03 white loss rapid timeout     B00 King's Pawn Game  vs Carol
#   G4 2023-11-04 black loss rapid checkmate   D00 Queen's Pawn Game vs Dave
#   G5 2023-11-05 white loss blitz timeout     C50 Italian Game      vs Eve  (rated=False)
#   G6 2023-11-06 black draw rapid draw_agreement C50 Italian Game   vs Frank
#
# Totals: 6 games, 1 win / 1 draw / 4 losses.
# White: 3 games (1W 0D 2L).  Black: 3 games (0W 1D 2L).
# Blitz: 3 games (1W 0D 2L).  Rapid: 3 games (0W 1D 2L).
# G2-G5 form a run of four consecutive losses; G5 is bucketed under "3+"
# (the tilt bucket counts consecutive losses *before* the current game).
#
# Opening positions (ply 1 then ply 2):
#   G1 e4 e5, G2 d4 d5, G3 e4 c5, G4 e4 c5, G5 e4 e5, G6 d4 d5
# so the starting-position tree has e4 (4 games) and d4 (2 games), while the
# position after 1.e4 has the black replies e5 (G1, G5) and c5 (G3, G4).
# ---------------------------------------------------------------------------

SEED_GAMES = [
    {
        "url": "https://www.chess.com/game/live/100001",
        "end_time": datetime(2023, 11, 1, 10, 0, tzinfo=timezone.utc),
        "time_class": "blitz",
        "time_control": "180",
        "rated": True,
        "player_color": "white",
        "result": "win",
        "termination": "checkmate",
        "player_rating": 1600,
        "opponent_username": "Alice",
        "opponent_rating": 1500,
        "eco": "B00",
        "opening_name": "King's Pawn Game",
        "ply_count": 4,
        "pgn": "1. e4 e5 2. Nf3 Nc6 1-0",
        "positions": [
            (1, STARTING_FEN, "e2e4", "e4", 178.0, 2.0),
            (2, AFTER_E4_FEN, "e7e5", "e5", 178.0, 2.0),
        ],
    },
    {
        "url": "https://www.chess.com/game/live/100002",
        "end_time": datetime(2023, 11, 2, 10, 0, tzinfo=timezone.utc),
        "time_class": "blitz",
        "time_control": "180",
        "rated": True,
        "player_color": "black",
        "result": "loss",
        "termination": "resignation",
        "player_rating": 1595,
        "opponent_username": "Bob",
        "opponent_rating": 1520,
        "eco": "C20",
        "opening_name": "King's Pawn Game",
        "ply_count": 4,
        "pgn": "1. d4 d5 2. c4 e6 0-1",
        "positions": [
            (1, STARTING_FEN, "d2d4", "d4", 178.0, 2.0),
            (2, AFTER_D4_FEN, "d7d5", "d5", 178.0, 2.0),
        ],
    },
    {
        "url": "https://www.chess.com/game/live/100003",
        "end_time": datetime(2023, 11, 3, 10, 0, tzinfo=timezone.utc),
        "time_class": "rapid",
        "time_control": "600",
        "rated": True,
        "player_color": "white",
        "result": "loss",
        "termination": "timeout",
        "player_rating": 1580,
        "opponent_username": "Carol",
        "opponent_rating": 1400,
        "eco": "B00",
        "opening_name": "King's Pawn Game",
        "ply_count": 4,
        "pgn": "1. e4 c5 2. Nf3 d6 0-1",
        "positions": [
            (1, STARTING_FEN, "e2e4", "e4", 178.0, 2.0),
            (2, AFTER_E4_FEN, "c7c5", "c5", 178.0, 2.0),
        ],
    },
    {
        "url": "https://www.chess.com/game/live/100004",
        "end_time": datetime(2023, 11, 4, 10, 0, tzinfo=timezone.utc),
        "time_class": "rapid",
        "time_control": "600",
        "rated": True,
        "player_color": "black",
        "result": "loss",
        "termination": "checkmate",
        "player_rating": 1570,
        "opponent_username": "Dave",
        "opponent_rating": 1450,
        "eco": "D00",
        "opening_name": "Queen's Pawn Game",
        "ply_count": 4,
        "pgn": "1. e4 c5 2. Nf3 d6 0-1",
        "positions": [
            (1, STARTING_FEN, "e2e4", "e4", 178.0, 2.0),
            (2, AFTER_E4_FEN, "c7c5", "c5", 178.0, 2.0),
        ],
    },
    {
        "url": "https://www.chess.com/game/live/100005",
        "end_time": datetime(2023, 11, 5, 10, 0, tzinfo=timezone.utc),
        "time_class": "blitz",
        "time_control": "180",
        "rated": False,
        "player_color": "white",
        "result": "loss",
        "termination": "timeout",
        "player_rating": 1560,
        "opponent_username": "Eve",
        "opponent_rating": 1480,
        "eco": "C50",
        "opening_name": "Italian Game",
        "ply_count": 4,
        "pgn": "1. e4 e5 2. Nf3 Nc6 0-1",
        "positions": [
            (1, STARTING_FEN, "e2e4", "e4", 178.0, 2.0),
            (2, AFTER_E4_FEN, "e7e5", "e5", 178.0, 2.0),
        ],
    },
    {
        "url": "https://www.chess.com/game/live/100006",
        "end_time": datetime(2023, 11, 6, 10, 0, tzinfo=timezone.utc),
        "time_class": "rapid",
        "time_control": "600",
        "rated": True,
        "player_color": "black",
        "result": "draw",
        "termination": "draw_agreement",
        "player_rating": 1555,
        "opponent_username": "Frank",
        "opponent_rating": 1500,
        "eco": "C50",
        "opening_name": "Italian Game",
        "ply_count": 4,
        "pgn": "1. d4 d5 2. c4 e6 1/2-1/2",
        "positions": [
            (1, STARTING_FEN, "d2d4", "d4", 178.0, 2.0),
            (2, AFTER_D4_FEN, "d7d5", "d5", 178.0, 2.0),
        ],
    },
]


@pytest.fixture(autouse=True)
def reset_sync_state() -> Iterator[None]:
    """Keep the module-level sync manager from leaking state across tests."""
    sync_manager.reset()
    yield
    sync_manager.reset()


@pytest.fixture
async def db_engine(tmp_path):
    """A disposable SQLite database file, one per test."""
    database_url = f"sqlite+aiosqlite:///{tmp_path / 'test.db'}"
    engine = create_async_engine(database_url)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield engine
    finally:
        await engine.dispose()


@pytest.fixture
async def session_factory(db_engine):
    """Session factory usable both in tests and as ``sync_player``'s argument."""
    return async_sessionmaker(
        db_engine, class_=AsyncSession, expire_on_commit=False
    )


@pytest.fixture
async def client(session_factory) -> AsyncIterator[httpx.AsyncClient]:
    """An HTTP client for the app with ``get_db`` pointed at the temp database."""

    async def override_get_db() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    transport = ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as async_client:
            yield async_client
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
async def seeded(session_factory) -> dict:
    """Insert the deterministic player/games/positions documented above."""
    async with session_factory() as session:
        player = Player(
            username="seeduser",
            avatar_url="https://images.chesscomfiles.com/seed-avatar.png",
            title="IM",
            ratings_json=json.dumps(SEED_RATINGS),
            last_synced_at=datetime(2023, 12, 1, tzinfo=timezone.utc),
        )
        session.add(player)
        await session.flush()

        records: list[dict] = []
        for spec in SEED_GAMES:
            game = Game(
                player_id=player.id,
                chesscom_url=spec["url"],
                end_time=spec["end_time"],
                time_class=spec["time_class"],
                time_control=spec["time_control"],
                rated=spec["rated"],
                player_color=spec["player_color"],
                result=spec["result"],
                termination=spec["termination"],
                player_rating=spec["player_rating"],
                opponent_username=spec["opponent_username"],
                opponent_rating=spec["opponent_rating"],
                eco=spec["eco"],
                opening_name=spec["opening_name"],
                ply_count=spec["ply_count"],
                pgn=spec["pgn"],
                chesscom_accuracy=None,
            )
            session.add(game)
            await session.flush()

            for ply, fen_key, move_uci, move_san, clock, spent in spec[
                "positions"
            ]:
                session.add(
                    GamePosition(
                        game_id=game.id,
                        ply=ply,
                        fen_key=fen_key,
                        move_uci=move_uci,
                        move_san=move_san,
                        clock_remaining_sec=clock,
                        time_spent_sec=spent,
                    )
                )

            records.append({"id": game.id, **spec})

        await session.commit()

    return {"player_id": player.id, "games": records}
