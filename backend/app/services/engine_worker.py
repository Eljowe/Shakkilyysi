"""Native Stockfish batch game analysis and personal blunder puzzle extraction."""

from __future__ import annotations

import asyncio
import io
import json
import math
import shutil
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Protocol

import chess
import chess.engine
import chess.pgn
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.db.models import EngineAnalysis, Game, PersonalPuzzle, Player
from app.db.session import AsyncSessionLocal
from app.schemas import BatchAnalysisStatusOut

# Lichess sigmoid constant for converting centipawns -> expected win probability
_WIN_PROB_K = 0.00368208
_MATE_CP = 10000


def cp_to_win_prob(cp: int | None, mate: int | None = None) -> float:
    """Return White's expected win probability in [0.0, 1.0]."""
    if mate is not None:
        return 1.0 if mate > 0 else 0.0
    if cp is None:
        return 0.5
    clamped = max(-2000, min(2000, cp))
    return 1.0 / (1.0 + math.exp(-_WIN_PROB_K * clamped))


def classify_win_prob_drop(drop: float) -> str:
    """Classify a player's move by its drop in expected win probability."""
    if drop >= 0.20:
        return "blunder"
    if drop >= 0.10:
        return "mistake"
    if drop >= 0.05:
        return "inaccuracy"
    if drop <= 0.01:
        return "best"
    return "good"


def move_accuracy_from_wp_drop(drop: float) -> float:
    """Lichess-style per-move accuracy score in [0.0, 100.0] from win-prob drop."""
    if drop <= 0.0:
        return 100.0
    pct_drop = drop * 100.0
    raw = 103.1668 * math.exp(-0.04354 * pct_drop) - 3.1669
    return max(0.0, min(100.0, raw))


_PIECE_VALUES = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 100,
}


def detect_tactical_motif(
    board_before: chess.Board,
    played_move: chess.Move,
    best_move: chess.Move | None,
    mate_before: int | None,
    mate_after: int | None,
) -> str:
    """Classify the primary tactical motif of a blunder using python-chess."""
    mover = board_before.turn
    opponent = not mover

    # 1. Missed forced mate or walked into forced mate
    if mate_before is not None and ((mover == chess.WHITE and mate_before > 0) or (mover == chess.BLACK and mate_before < 0)):
        return "missed_mate"
    if mate_after is not None and ((mover == chess.WHITE and mate_after < 0) or (mover == chess.BLACK and mate_after > 0)):
        # Check if mover's king is trapped on the back rank
        king_sq = board_before.king(mover)
        if king_sq is not None and chess.square_rank(king_sq) in (0, 7):
            return "back_rank"
        return "allowed_mate"

    # 2. Best move was a fork (attacks >= 2 valuable opponent pieces)
    if best_move is not None and best_move in board_before.legal_moves:
        b_best = board_before.copy()
        b_best.push(best_move)
        attacked_valuable = 0
        for sq in b_best.attacks(best_move.to_square):
            piece = b_best.piece_at(sq)
            if piece and piece.color == opponent and _PIECE_VALUES.get(piece.piece_type, 0) >= 3:
                attacked_valuable += 1
        if attacked_valuable >= 2:
            return "fork"

    # 3. Played move hung a piece (moved piece or another piece left undefended & attacked)
    b_after = board_before.copy()
    if played_move in b_after.legal_moves:
        b_after.push(played_move)
        moved_piece = b_after.piece_at(played_move.to_square)
        if moved_piece and _PIECE_VALUES.get(moved_piece.piece_type, 0) >= 3:
            if b_after.is_attacked_by(opponent, played_move.to_square) and not b_after.is_attacked_by(mover, played_move.to_square):
                return "hanging_piece"
        # Check if any piece of mover is pinned to king
        king_sq = b_after.king(mover)
        if king_sq is not None:
            for sq, pc in b_after.piece_map().items():
                if pc.color == mover and pc.piece_type != chess.KING and b_after.is_pinned(mover, sq):
                    return "pin_or_skewer"
        # Check any undefended valuable piece attacked by opponent
        for sq, pc in b_after.piece_map().items():
            if pc.color == mover and _PIECE_VALUES.get(pc.piece_type, 0) >= 3:
                if b_after.is_attacked_by(opponent, sq) and not b_after.is_attacked_by(mover, sq):
                    return "hanging_piece"

    return "tactical_blunder"


@dataclass(slots=True)
class PositionEval:
    cp: int | None
    mate: int | None
    best_move_uci: str | None


class PositionEvaluator(Protocol):
    """Protocol allowing native Stockfish or deterministic test stubs."""

    engine_version: str

    def evaluate(self, board: chess.Board, depth: int) -> PositionEval: ...
    def close(self) -> None: ...


class StockfishEvaluator:
    """Synchronous UCI wrapper around a local Stockfish binary."""

    def __init__(self, binary_path: str) -> None:
        self._engine = chess.engine.SimpleEngine.popen_uci(binary_path)
        self.engine_version = str(self._engine.id.get("name", "Stockfish"))

    def evaluate(self, board: chess.Board, depth: int) -> PositionEval:
        info = self._engine.analyse(board, chess.engine.Limit(depth=depth))
        score = info.get("score")
        cp: int | None = None
        mate: int | None = None
        if score is not None:
            white_score = score.white()
            if white_score.is_mate():
                mate = white_score.mate()
            else:
                cp = white_score.score()
        pv = info.get("pv") or []
        best_uci = pv[0].uci() if pv else None
        return PositionEval(cp=cp, mate=mate, best_move_uci=best_uci)

    def close(self) -> None:
        try:
            self._engine.quit()
        except Exception:
            pass


def resolve_stockfish_binary() -> str | None:
    """Find a usable Stockfish binary from settings or PATH."""
    if settings.stockfish_path:
        return settings.stockfish_path
    for candidate in ("stockfish", "stockfish.exe"):
        found = shutil.which(candidate)
        if found:
            return found
    return None


def _score_to_cp_for_acpl(cp: int | None, mate: int | None) -> int:
    if mate is not None:
        return _MATE_CP if mate > 0 else -_MATE_CP
    return max(-1000, min(1000, cp or 0))


def build_analysis_from_evals(
    game: Game,
    evals_by_ply: dict[int, PositionEval],
    *,
    depth: int,
    engine_version: str,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Build EngineAnalysis fields + PersonalPuzzle dicts from per-ply PositionEval map."""
    pgn_game = chess.pgn.read_game(io.StringIO(game.pgn or ""))
    if pgn_game is None:
        return (
            {
                "depth": depth,
                "engine_version": engine_version,
                "evals_json": "[]",
                "acpl": 0.0,
                "accuracy": None,
                "opening_acpl": None,
                "middlegame_acpl": None,
                "endgame_acpl": None,
                "blunders": 0,
                "mistakes": 0,
                "inaccuracies": 0,
                "reached_winning": False,
                "reached_losing": False,
            },
            [],
        )

    board = pgn_game.board()
    player_is_white = game.player_color == "white"

    prev_eval = evals_by_ply.get(0, PositionEval(cp=20, mate=None, best_move_uci=None))
    prev_wp_white = cp_to_win_prob(prev_eval.cp, prev_eval.mate)

    eval_records: list[dict[str, Any]] = []
    puzzles: list[dict[str, Any]] = []

    cpl_all: list[int] = []
    acc_all: list[float] = []
    cpl_opening: list[int] = []
    cpl_middle: list[int] = []
    cpl_endgame: list[int] = []

    blunders = 0
    mistakes = 0
    inaccuracies = 0
    reached_winning = False
    reached_losing = False

    for ply, move in enumerate(pgn_game.mainline_moves(), start=1):
        mover_is_white = board.turn == chess.WHITE
        fen_before = board.fen()
        board_before = board.copy()
        played_san = board.san(move)
        played_uci = move.uci()
        best_uci_before = prev_eval.best_move_uci
        best_mv_before: chess.Move | None = None
        best_san_before: str | None = None
        if best_uci_before:
            try:
                cand = chess.Move.from_uci(best_uci_before)
                if cand in board.legal_moves:
                    best_mv_before = cand
                    best_san_before = board.san(cand)
            except ValueError:
                best_san_before = None

        board.push(move)
        curr_eval = evals_by_ply.get(ply, prev_eval)
        curr_wp_white = cp_to_win_prob(curr_eval.cp, curr_eval.mate)

        player_cp_after = _score_to_cp_for_acpl(curr_eval.cp, curr_eval.mate)
        if not player_is_white:
            player_cp_after = -player_cp_after
        if player_cp_after >= 300:
            reached_winning = True
        if player_cp_after <= -200:
            reached_losing = True

        if mover_is_white:
            wp_drop = max(0.0, prev_wp_white - curr_wp_white)
            cp_loss = max(
                0,
                _score_to_cp_for_acpl(prev_eval.cp, prev_eval.mate)
                - _score_to_cp_for_acpl(curr_eval.cp, curr_eval.mate),
            )
        else:
            wp_drop = max(0.0, curr_wp_white - prev_wp_white)
            cp_loss = max(
                0,
                _score_to_cp_for_acpl(curr_eval.cp, curr_eval.mate)
                - _score_to_cp_for_acpl(prev_eval.cp, prev_eval.mate),
            )

        classification = classify_win_prob_drop(wp_drop)
        if best_uci_before and played_uci == best_uci_before:
            classification = "best"
            cp_loss = 0
            wp_drop = 0.0

        eval_records.append(
            {
                "ply": ply,
                "cp": curr_eval.cp,
                "mate": curr_eval.mate,
                "best_move_uci": best_uci_before,
                "win_prob": round(curr_wp_white, 4),
                "classification": classification,
            }
        )

        if mover_is_white == player_is_white:
            capped_cpl = min(1000, cp_loss)
            cpl_all.append(capped_cpl)
            acc_all.append(move_accuracy_from_wp_drop(wp_drop))
            if ply <= 20:
                cpl_opening.append(capped_cpl)
            elif ply <= 60:
                cpl_middle.append(capped_cpl)
            else:
                cpl_endgame.append(capped_cpl)

            if classification == "blunder":
                blunders += 1
                if best_uci_before and best_san_before and best_uci_before != played_uci:
                    motif = detect_tactical_motif(
                        board_before,
                        move,
                        best_mv_before,
                        prev_eval.mate,
                        curr_eval.mate,
                    )
                    puzzles.append(
                        {
                            "player_id": game.player_id,
                            "game_id": game.id,
                            "ply": ply,
                            "fen": fen_before,
                            "player_color": game.player_color,
                            "played_move_uci": played_uci,
                            "played_move_san": played_san,
                            "best_move_uci": best_uci_before,
                            "best_move_san": best_san_before,
                            "eval_before_cp": _score_to_cp_for_acpl(
                                prev_eval.cp, prev_eval.mate
                            ),
                            "eval_after_cp": _score_to_cp_for_acpl(
                                curr_eval.cp, curr_eval.mate
                            ),
                            "win_prob_drop": round(wp_drop, 4),
                            "motif": motif,
                        }
                    )
            elif classification == "mistake":
                mistakes += 1
            elif classification == "inaccuracy":
                inaccuracies += 1

        prev_eval = curr_eval
        prev_wp_white = curr_wp_white

    def _avg(values: list[int]) -> float | None:
        return round(sum(values) / len(values), 1) if values else None

    analysis_fields = {
        "depth": depth,
        "engine_version": engine_version,
        "evals_json": json.dumps(eval_records),
        "acpl": _avg(cpl_all) or 0.0,
        "accuracy": round(sum(acc_all) / len(acc_all), 1) if acc_all else None,
        "opening_acpl": _avg(cpl_opening),
        "middlegame_acpl": _avg(cpl_middle),
        "endgame_acpl": _avg(cpl_endgame),
        "blunders": blunders,
        "mistakes": mistakes,
        "inaccuracies": inaccuracies,
        "reached_winning": reached_winning,
        "reached_losing": reached_losing,
    }
    return analysis_fields, puzzles


def analyze_game_sync(
    game: Game,
    evaluator: PositionEvaluator,
    depth: int = 14,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Run move-by-move engine evaluation on one Game and extract blunder puzzles."""
    pgn_game = chess.pgn.read_game(io.StringIO(game.pgn or ""))
    if pgn_game is None:
        return build_analysis_from_evals(
            game, {}, depth=depth, engine_version=evaluator.engine_version
        )

    board = pgn_game.board()
    evals_by_ply: dict[int, PositionEval] = {0: evaluator.evaluate(board, depth)}
    for ply, move in enumerate(pgn_game.mainline_moves(), start=1):
        board.push(move)
        evals_by_ply[ply] = evaluator.evaluate(board, depth)

    return build_analysis_from_evals(
        game, evals_by_ply, depth=depth, engine_version=evaluator.engine_version
    )


class AnalysisManager:
    """Manages background Stockfish batch analysis jobs and SSE subscribers."""

    def __init__(self) -> None:
        self._statuses: dict[str, BatchAnalysisStatusOut] = {}
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._subscribers: dict[str, set[asyncio.Queue[BatchAnalysisStatusOut]]] = {}

    def get_status(self, username: str) -> BatchAnalysisStatusOut:
        key = username.strip().lower()
        st = self._statuses.get(key)
        return st.model_copy(deep=True) if st else BatchAnalysisStatusOut(username=key)

    def is_running(self, username: str) -> bool:
        task = self._tasks.get(username.strip().lower())
        return task is not None and not task.done()

    def subscribe(self, username: str) -> asyncio.Queue[BatchAnalysisStatusOut]:
        key = username.strip().lower()
        q: asyncio.Queue[BatchAnalysisStatusOut] = asyncio.Queue()
        self._subscribers.setdefault(key, set()).add(q)
        return q

    def unsubscribe(
        self, username: str, queue: asyncio.Queue[BatchAnalysisStatusOut]
    ) -> None:
        key = username.strip().lower()
        qs = self._subscribers.get(key)
        if qs:
            qs.discard(queue)
            if not qs:
                self._subscribers.pop(key, None)

    def _record(self, status: BatchAnalysisStatusOut) -> None:
        snap = status.model_copy(deep=True)
        self._statuses[snap.username] = snap
        for q in list(self._subscribers.get(snap.username, ())):
            try:
                q.put_nowait(snap.model_copy(deep=True))
            except asyncio.QueueFull:
                pass

    async def start_batch(
        self,
        username: str,
        *,
        limit: int = 10,
        depth: int = 14,
        evaluator_factory: Callable[[], PositionEvaluator] | None = None,
        session_factory: (
            Callable[[], AbstractAsyncContextManager[AsyncSession]] | None
        ) = None,
    ) -> BatchAnalysisStatusOut:
        key = username.strip().lower()
        if self.is_running(key):
            return self.get_status(key)
        status = BatchAnalysisStatusOut(username=key, status="running")
        self._record(status)
        self._tasks[key] = asyncio.create_task(
            self._run(
                key,
                limit=limit,
                depth=depth,
                evaluator_factory=evaluator_factory,
                session_factory=session_factory,
            )
        )
        return self.get_status(key)

    async def _run(
        self,
        username: str,
        *,
        limit: int,
        depth: int,
        evaluator_factory: Callable[[], PositionEvaluator] | None,
        session_factory: (
            Callable[[], AbstractAsyncContextManager[AsyncSession]] | None
        ),
    ) -> None:
        try:
            st = await run_batch_analysis(
                username,
                limit=limit,
                depth=depth,
                evaluator_factory=evaluator_factory,
                session_factory=session_factory,
            )
        except Exception as exc:
            st = self.get_status(username)
            st.status = "error"
            st.error = str(exc)
            st.current_game_id = None
        self._record(st)
        self._tasks.pop(username, None)


analysis_manager = AnalysisManager()


async def run_batch_analysis(
    username: str,
    *,
    limit: int = 10,
    depth: int = 14,
    evaluator_factory: Callable[[], PositionEvaluator] | None = None,
    session_factory: (
        Callable[[], AbstractAsyncContextManager[AsyncSession]] | None
    ) = None,
) -> BatchAnalysisStatusOut:
    """Analyze up to ``limit`` unanalyzed recent games for ``username``."""
    key = username.strip().lower()
    factory = session_factory or AsyncSessionLocal
    status = BatchAnalysisStatusOut(username=key, status="running")
    analysis_manager._record(status)

    if evaluator_factory is None:
        binary = resolve_stockfish_binary()
        if not binary:
            status.status = "error"
            status.error = (
                "Native Stockfish binary not found. Install Stockfish and add it to PATH "
                "or set STOCKFISH_PATH in backend/.env."
            )
            analysis_manager._record(status)
            return status
        evaluator_factory = lambda: StockfishEvaluator(binary)  # noqa: E731

    async with factory() as session:
        player = await session.scalar(select(Player).where(Player.username == key))
        if player is None:
            status.status = "error"
            status.error = f"Player '{key}' not found"
            analysis_manager._record(status)
            return status

        analyzed_ids_subq = select(EngineAnalysis.game_id)
        games = list(
            (
                await session.scalars(
                    select(Game)
                    .where(
                        Game.player_id == player.id,
                        ~Game.id.in_(analyzed_ids_subq),
                    )
                    .order_by(Game.end_time.desc())
                    .limit(limit)
                )
            ).all()
        )

    status.total_games = len(games)
    analysis_manager._record(status)
    if not games:
        status.status = "completed"
        analysis_manager._record(status)
        return status

    evaluator = await asyncio.to_thread(evaluator_factory)
    try:
        for game in games:
            status.current_game_id = game.id
            analysis_manager._record(status)

            fields, puzzle_dicts = await asyncio.to_thread(
                analyze_game_sync, game, evaluator, depth
            )

            async with factory() as session:
                existing = await session.scalar(
                    select(EngineAnalysis).where(EngineAnalysis.game_id == game.id)
                )
                if existing is None:
                    session.add(EngineAnalysis(game_id=game.id, **fields))
                for pdict in puzzle_dicts:
                    dup = await session.scalar(
                        select(PersonalPuzzle).where(
                            PersonalPuzzle.game_id == pdict["game_id"],
                            PersonalPuzzle.ply == pdict["ply"],
                        )
                    )
                    if dup is None:
                        session.add(
                            PersonalPuzzle(
                                **pdict,
                                next_review_at=datetime.now(timezone.utc),
                            )
                        )
                        status.puzzles_created += 1
                await session.commit()

            status.analyzed_games += 1
            analysis_manager._record(status)
    finally:
        await asyncio.to_thread(evaluator.close)

    status.status = "completed"
    status.current_game_id = None
    analysis_manager._record(status)
    return status
