from __future__ import annotations

from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.models import Game, Player
from app.db.session import Base, get_db
from app.main import app


@pytest.fixture
async def study_db_factory(tmp_path):
    db_file = tmp_path / "study_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    async def _override():
        async with factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override
    try:
        yield factory
    finally:
        app.dependency_overrides.clear()
        await engine.dispose()


async def test_sort_games_by_lowest_opening_win_rate_and_study_plan(
    study_db_factory,
) -> None:
    now = datetime.now(timezone.utc)
    async with study_db_factory() as session:
        player = Player(username="joel", last_synced_at=now)
        session.add(player)
        await session.flush()

        # Strong White opening C50 (Italian): 3/3 wins (100%)
        # Weak Black opening B20 (Sicilian): 0/3 wins (0%)
        games = [
            Game(
                player_id=player.id,
                chesscom_url=f"https://www.chess.com/game/live/c50-{i}",
                end_time=now - timedelta(hours=10 - i),
                time_class="rapid",
                time_control="600",
                rated=True,
                player_color="white",
                result="win",
                termination="checkmate",
                player_rating=1500,
                opponent_username=f"opp_w_{i}",
                opponent_rating=1500,
                eco="C50",
                opening_name="Italian Game",
                ply_count=40,
                pgn="1. e4 e5 *",
            )
            for i in range(3)
        ] + [
            Game(
                player_id=player.id,
                chesscom_url=f"https://www.chess.com/game/live/b20-{i}",
                end_time=now - timedelta(hours=5 - i),
                time_class="rapid",
                time_control="600",
                rated=True,
                player_color="black",
                result="loss",
                termination="timeout",
                player_rating=1480,
                opponent_username=f"opp_b_{i}",
                opponent_rating=1510,
                eco="B20",
                opening_name="Sicilian Defense",
                ply_count=36,
                pgn="1. e4 c5 *",
            )
            for i in range(3)
        ]
        session.add_all(games)
        await session.commit()

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as ac:
        # Sort by lowest opening win rate -> B20 (0%) should come before C50 (100%)
        resp = await ac.get(
            "/api/players/joel/games?sort_by=lowest_opening_win_rate"
        )
        assert resp.status_code == 200
        items = resp.json()["items"]
        assert len(items) == 6
        assert items[0]["eco"] == "B20"
        assert items[0]["opening_win_rate"] == 0.0
        assert items[-1]["eco"] == "C50"
        assert items[-1]["opening_win_rate"] == 100.0

        # Study plan should flag C50 as a strength and B20 as a weakness + recommendation
        sp = await ac.get("/api/analytics/joel/study-plan")
        assert sp.status_code == 200
        data = sp.json()
        assert data["total_games"] == 6
        assert any(s["eco"] == "C50" for s in data["strengths"])
        assert any(w["eco"] == "B20" for w in data["weaknesses"])
        assert any("Sicilian Defense" in r["title"] for r in data["recommendations"])


async def test_study_plan_aggregates_by_eco_and_ignores_result_filter(
    study_db_factory,
) -> None:
    now = datetime.now(timezone.utc)
    async with study_db_factory() as session:
        player = Player(username="eco_tester", last_synced_at=now)
        session.add(player)
        await session.flush()

        # C50 (White): 3 wins -> strength. B20 (Black): 4 losses split across two
        # opening names -> must collapse into a single 0/4 weakness.
        games = [
            Game(
                player_id=player.id,
                chesscom_url=f"https://www.chess.com/game/live/c50-{i}",
                end_time=now - timedelta(hours=20 - i),
                time_class="rapid",
                time_control="600",
                rated=True,
                player_color="white",
                result="win",
                termination="checkmate",
                player_rating=1500,
                opponent_username=f"opp_c50_{i}",
                opponent_rating=1500,
                eco="C50",
                opening_name="Italian Game: Giuoco Piano",
                ply_count=40,
                pgn="1. e4 e5 *",
            )
            for i in range(3)
        ] + [
            Game(
                player_id=player.id,
                chesscom_url=f"https://www.chess.com/game/live/b20-bowdler-{i}",
                end_time=now - timedelta(hours=10 - i),
                time_class="rapid",
                time_control="600",
                rated=True,
                player_color="black",
                result="loss",
                termination="resigned",
                player_rating=1480,
                opponent_username=f"opp_b20a_{i}",
                opponent_rating=1510,
                eco="B20",
                opening_name="Sicilian Defense: Bowdler Attack",
                ply_count=36,
                pgn="1. e4 c5 *",
            )
            for i in range(2)
        ] + [
            Game(
                player_id=player.id,
                chesscom_url=f"https://www.chess.com/game/live/b20-closed-{i}",
                end_time=now - timedelta(hours=5 - i),
                time_class="rapid",
                time_control="600",
                rated=True,
                player_color="black",
                result="loss",
                termination="resigned",
                player_rating=1480,
                opponent_username=f"opp_b20b_{i}",
                opponent_rating=1510,
                eco="B20",
                opening_name="Sicilian Defense: Closed",
                ply_count=38,
                pgn="1. e4 c5 *",
            )
            for i in range(2)
        ]
        session.add_all(games)
        await session.commit()

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as ac:
        # result=loss must be ignored: all 7 games still feed the plan.
        resp = await ac.get(
            "/api/analytics/eco_tester/study-plan?time_class=rapid&result=loss"
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["total_games"] == 7

        # Both B20 sub-lines collapse into one 0/4 bucket.
        b20_weaknesses = [w for w in data["weaknesses"] if w["eco"] == "B20"]
        assert b20_weaknesses
        assert any(
            "Only 0 wins in 4 games" in w["detail"] for w in b20_weaknesses
        )

        assert any(s["eco"] == "C50" for s in data["strengths"])

        # Recommendation must carry the supplied time-class filter through.
        b20_routes = [
            r["action_route"]
            for r in data["recommendations"]
            if "eco=B20" in r["action_route"]
        ]
        assert b20_routes
        assert any("time_class=rapid" in route for route in b20_routes)


async def test_overview_tilt_resets_after_two_hour_session_gap(
    study_db_factory,
) -> None:
    now = datetime.now(timezone.utc)
    async with study_db_factory() as session:
        player = Player(username="tilt_tester", last_synced_at=now)
        session.add(player)
        await session.flush()

        # Losses >2 hours apart never count as consecutive tilt losses: each game
        # starts a fresh session, so every run bucket must be "0".
        games = [
            Game(
                player_id=player.id,
                chesscom_url=f"https://www.chess.com/game/live/tilt-{i}",
                end_time=now - timedelta(hours=5 * i),
                time_class="rapid",
                time_control="600",
                rated=True,
                player_color="white" if i % 2 == 0 else "black",
                result="loss",
                termination="resigned",
                player_rating=1500,
                opponent_username=f"opp_tilt_{i}",
                opponent_rating=1500,
                eco="C50",
                opening_name="Italian Game",
                ply_count=40,
                pgn="1. e4 e5 *",
            )
            for i in range(4)
        ]
        session.add_all(games)
        await session.commit()

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as ac:
        resp = await ac.get("/api/analytics/tilt_tester/overview")
        assert resp.status_code == 200
        tilt_stats = resp.json()["tilt_stats"]
        assert tilt_stats["0"]["games"] == 4
        assert tilt_stats["1"]["games"] == 0
        assert tilt_stats["2"]["games"] == 0
