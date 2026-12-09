from __future__ import annotations

from datetime import datetime, timezone

import chess
import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.models import Game, Player
from app.db.session import Base, get_db
from app.main import app
from app.services.engine_worker import detect_tactical_motif, move_accuracy_from_wp_drop


@pytest.fixture
async def pro_db_factory(tmp_path):
    db_file = tmp_path / "pro_test.db"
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


def test_accuracy_and_motif_detection() -> None:
    assert move_accuracy_from_wp_drop(0.0) == 100.0
    assert move_accuracy_from_wp_drop(0.25) < 40.0

    # Missed forced mate
    board = chess.Board()
    assert (
        detect_tactical_motif(
            board,
            chess.Move.from_uci("e2e4"),
            chess.Move.from_uci("d2d4"),
            mate_before=2,
            mate_after=None,
        )
        == "missed_mate"
    )

    # Knight fork best move (Nf7 forks queen on d8 and rook on h8)
    fork_board = chess.Board("r2qkb1r/ppp2ppp/2n5/4N3/8/8/PPPPPPPP/R1BQKB1R w KQkq - 0 1")
    assert (
        detect_tactical_motif(
            fork_board,
            chess.Move.from_uci("e5d3"),
            chess.Move.from_uci("e5f7"),
            mate_before=None,
            mate_after=None,
        )
        == "fork"
    )


async def test_client_wasm_save_pgn_import_tpr_and_advanced_analytics(
    pro_db_factory,
) -> None:
    now = datetime.now(timezone.utc)
    pgn_import = (
        '[Event "Club Tournament"]\n'
        '[Date "2026.01.15"]\n'
        '[White "joel"]\n'
        '[Black "rival"]\n'
        '[Result "1-0"]\n'
        '[WhiteElo "1600"]\n'
        '[BlackElo "1680"]\n'
        '[ECO "C50"]\n'
        '[Opening "Italian Game"]\n\n'
        "1. e4 e5 2. Qh5 Nc6 1-0\n"
    )

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as ac:
        # 1. Import PGN
        imp = await ac.post(
            "/api/players/joel/import-pgn",
            json={"pgn": pgn_import},
        )
        assert imp.status_code == 200
        assert imp.json() == {"imported": 1, "skipped": 0}

        # Duplicate PGN is skipped
        imp2 = await ac.post(
            "/api/players/joel/import-pgn",
            json={"pgn": pgn_import},
        )
        assert imp2.json() == {"imported": 0, "skipped": 1}

        # 2. Opening TPR should be computed (1680 + 400 = 2080)
        ops = await ac.get("/api/analytics/joel/openings")
        assert ops.status_code == 200
        assert ops.json()[0]["performance_rating"] == 2080

        # 3. Save client-side Stockfish WASM evals -> computes accuracy, blunders, puzzles
        games = (await ac.get("/api/players/joel/games")).json()["items"]
        gid = games[0]["id"]
        save_resp = await ac.post(
            f"/api/analysis/{gid}/save",
            json={
                "depth": 10,
                "engine_version": "Stockfish WASM",
                "evals": [
                    {"ply": 0, "cp": 20, "mate": None, "best_move_uci": "e2e4"},
                    {"ply": 1, "cp": 25, "mate": None, "best_move_uci": "e7e5"},
                    {"ply": 2, "cp": 320, "mate": None, "best_move_uci": "g1f3"},
                    {"ply": 3, "cp": -180, "mate": None, "best_move_uci": "b8c6"},
                    {"ply": 4, "cp": -170, "mate": None, "best_move_uci": None},
                ],
            },
        )
        assert save_resp.status_code == 200
        saved = save_resp.json()
        assert saved["accuracy"] is not None
        assert saved["blunders"] == 1

        # Puzzle extracted with a motif tag
        puzzles = (await ac.get("/api/puzzles/joel")).json()
        assert len(puzzles) == 1
        assert puzzles[0]["motif"] is not None

        # 4. Advanced analytics (time of day, opponent rating band)
        adv = await ac.get("/api/analytics/joel/advanced")
        assert adv.status_code == 200
        adv_data = adv.json()
        assert len(adv_data["time_of_day"]) == 4
        higher_band = next(
            b for b in adv_data["opponent_bands"] if b["label"] == "Higher (+50+)"
        )
        assert higher_band["games"] == 1
        assert higher_band["win_rate"] == 100.0
