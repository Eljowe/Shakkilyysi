from __future__ import annotations

from datetime import datetime, timezone

import chess
import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.models import Game, GamePosition, Player
from app.db.session import Base, get_db
from app.main import app
from app.services.engine_worker import (
    PositionEval,
    classify_win_prob_drop,
    cp_to_win_prob,
    run_batch_analysis,
)


class FakeEvaluator:
    """Deterministic evaluator that simulates a White blunder on ply 3 (2. Qh5??)."""

    engine_version = "FakeStockfish 16"

    def __init__(self) -> None:
        self.calls = 0

    def evaluate(self, board: chess.Board, depth: int) -> PositionEval:
        # Ply 0..2: roughly equal, best move for White on ply 2 (before move 3) is g1f3
        ply = len(board.move_stack)
        if ply == 0:
            return PositionEval(cp=20, mate=None, best_move_uci="e2e4")
        if ply == 1:
            return PositionEval(cp=25, mate=None, best_move_uci="e7e5")
        if ply == 2:
            return PositionEval(cp=350, mate=None, best_move_uci="g1f3")
        if ply == 3:
            # White played a huge blunder dropping from +350 to -150
            return PositionEval(cp=-150, mate=None, best_move_uci="b8c6")
        return PositionEval(cp=-140, mate=None, best_move_uci=None)

    def close(self) -> None:
        return None


@pytest.fixture
async def m3_db_factory(tmp_path):
    db_file = tmp_path / "m3_test.db"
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


def test_win_prob_and_classification() -> None:
    assert abs(cp_to_win_prob(0) - 0.5) < 1e-6
    assert cp_to_win_prob(None, mate=3) == 1.0
    assert cp_to_win_prob(None, mate=-2) == 0.0
    assert classify_win_prob_drop(0.0) == "best"
    assert classify_win_prob_drop(0.03) == "good"
    assert classify_win_prob_drop(0.07) == "inaccuracy"
    assert classify_win_prob_drop(0.15) == "mistake"
    assert classify_win_prob_drop(0.25) == "blunder"


async def test_batch_analysis_puzzles_and_time_management(m3_db_factory) -> None:
    now = datetime.now(timezone.utc)
    pgn = (
        '[Event "Live Chess"]\n'
        '[White "alice"]\n'
        '[Black "bob"]\n'
        '[Result "1-0"]\n\n'
        "1. e4 {[%clk 0:09:58]} 1... e5 {[%clk 0:09:57]} "
        "2. Qh5 {[%clk 0:09:56]} 2... Nc6 {[%clk 0:09:50]} 1-0\n"
    )
    async with m3_db_factory() as session:
        player = Player(username="alice", last_synced_at=now)
        session.add(player)
        await session.flush()

        game = Game(
            player_id=player.id,
            chesscom_url="https://www.chess.com/game/live/777",
            end_time=now,
            time_class="rapid",
            time_control="600",
            rated=True,
            player_color="white",
            result="win",
            termination="resignation",
            player_rating=1550,
            opponent_username="bob",
            opponent_rating=1540,
            eco="C20",
            opening_name="King's Pawn Game",
            ply_count=4,
            pgn=pgn,
        )
        session.add(game)
        await session.flush()
        game_id = game.id

        session.add_all(
            [
                GamePosition(
                    game_id=game_id,
                    ply=1,
                    fen_key="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -",
                    move_uci="e2e4",
                    move_san="e4",
                    clock_remaining_sec=598.0,
                    time_spent_sec=2.0,  # impulsive (< 3s with > 60s left)
                ),
                GamePosition(
                    game_id=game_id,
                    ply=3,
                    fen_key="rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -",
                    move_uci="d1h5",
                    move_san="Qh5",
                    clock_remaining_sec=596.0,
                    time_spent_sec=2.0,  # impulsive
                ),
            ]
        )
        await session.commit()

    # Run batch Stockfish analysis with FakeEvaluator
    status = await run_batch_analysis(
        "alice",
        limit=5,
        depth=12,
        evaluator_factory=FakeEvaluator,
        session_factory=m3_db_factory,
    )
    assert status.status == "completed"
    assert status.analyzed_games == 1
    assert status.puzzles_created == 1

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as ac:
        # Game detail now includes EngineAnalysis
        gd = await ac.get(f"/api/games/{game_id}")
        assert gd.status_code == 200
        analysis = gd.json()["analysis"]
        assert analysis is not None
        assert analysis["blunders"] == 1
        assert len(analysis["evals"]) == 4

        # Time management endpoint includes clocks + phase accuracy
        tm = await ac.get("/api/analytics/alice/time-management")
        assert tm.status_code == 200
        tm_data = tm.json()
        assert tm_data["total_games_with_clocks"] == 1
        assert tm_data["impulsive_moves"] == 2
        assert tm_data["phase_accuracy"]["analyzed_games"] == 1
        assert tm_data["phase_accuracy"]["total_blunders"] == 1

        # Puzzles endpoint returns our extracted blunder puzzle
        pz = await ac.get("/api/puzzles/alice")
        assert pz.status_code == 200
        puzzles = pz.json()
        assert len(puzzles) == 1
        puzzle = puzzles[0]
        assert puzzle["played_move_san"] == "Qh5"
        assert puzzle["best_move_san"] == "Nf3"

        # Recording a solved attempt updates counters & schedules future review
        att = await ac.post(
            f"/api/puzzles/{puzzle['id']}/attempt", json={"solved": True}
        )
        assert att.status_code == 200
        assert att.json()["times_attempted"] == 1
        assert att.json()["times_solved"] == 1


def test_increment_clocks_and_variant_filtering() -> None:
    from app.services.pgn_parser import extract_pgn_clocks, parse_game

    # 180+2 game: White starts at 180, plays move 1 -> 179 (1s spent),
    # then spends 4s and receives +2s increment -> 177 (4.0s spent, not 2.0s)
    pgn = "1. e4 {[%clk 0:02:59]} 1... e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:57]} 2... Nc6 {[%clk 0:02:55]}"
    clocks = extract_pgn_clocks(pgn, "180+2")
    assert len(clocks) == 4
    assert clocks[0] == (1, "white", 179.0, 1.0)
    assert clocks[2] == (3, "white", 177.0, 4.0)

    # Chess960 variant should be skipped by standard chess parser
    raw_960 = {
        "url": "https://www.chess.com/game/live/960",
        "rules": "chess960",
        "end_time": 1739188800,
        "time_class": "blitz",
        "time_control": "180",
        "rated": True,
        "white": {"username": "alice", "rating": 1500, "result": "win"},
        "black": {"username": "bob", "rating": 1500, "result": "resigned"},
        "pgn": pgn,
    }
    assert parse_game(raw_960, username="alice", pgn=pgn) is None
