"""Advanced analytics: time-of-day, opponent rating bands, and endgame material types."""

from __future__ import annotations

import io
from collections import defaultdict

import chess
import chess.pgn
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Game
from app.services.analytics import GameFilters, _rate, build_filters


def _classify_endgame(pgn_text: str, ply_count: int) -> str | None:
    """Classify endgame material type from the final board of games >= 40 plies."""
    if ply_count < 40 or not pgn_text:
        return None
    try:
        g = chess.pgn.read_game(io.StringIO(pgn_text))
        if g is None:
            return None
        board = g.end().board()
    except Exception:
        return None

    queens = len(board.pieces(chess.QUEEN, chess.WHITE)) + len(
        board.pieces(chess.QUEEN, chess.BLACK)
    )
    rooks = len(board.pieces(chess.ROOK, chess.WHITE)) + len(
        board.pieces(chess.ROOK, chess.BLACK)
    )
    minors = (
        len(board.pieces(chess.BISHOP, chess.WHITE))
        + len(board.pieces(chess.BISHOP, chess.BLACK))
        + len(board.pieces(chess.KNIGHT, chess.WHITE))
        + len(board.pieces(chess.KNIGHT, chess.BLACK))
    )

    if queens == 0 and rooks == 0 and minors == 0:
        return "Pawn endgame"
    if queens == 0 and rooks > 0 and minors == 0:
        return "Rook endgame"
    if queens == 0 and rooks == 0 and minors > 0:
        return "Minor piece"
    if queens > 0 and rooks == 0 and minors <= 1:
        return "Queen endgame"
    if queens == 0 and rooks > 0 and minors > 0:
        return "Rook + Minor"
    return None


def _time_of_day_bucket(hour: int) -> str:
    if hour < 6:
        return "Night (00–06)"
    if hour < 12:
        return "Morning (06–12)"
    if hour < 18:
        return "Afternoon (12–18)"
    return "Evening (18–24)"


async def get_advanced_analytics(
    session: AsyncSession,
    player_id: int,
    filters: GameFilters | None = None,
) -> dict:
    clauses = build_filters(player_id, filters)
    rows = (
        await session.execute(
            select(
                Game.end_time,
                Game.result,
                Game.player_rating,
                Game.opponent_rating,
                Game.ply_count,
                Game.pgn,
            ).where(*clauses)
        )
    ).all()

    tod_counts: dict[str, dict[str, int]] = {
        "Morning (06–12)": {"games": 0, "wins": 0, "draws": 0, "losses": 0},
        "Afternoon (12–18)": {"games": 0, "wins": 0, "draws": 0, "losses": 0},
        "Evening (18–24)": {"games": 0, "wins": 0, "draws": 0, "losses": 0},
        "Night (00–06)": {"games": 0, "wins": 0, "draws": 0, "losses": 0},
    }
    opp_bands: dict[str, dict[str, int]] = {
        "Lower (-50+)": {"games": 0, "wins": 0, "draws": 0, "losses": 0},
        "Equal (±50)": {"games": 0, "wins": 0, "draws": 0, "losses": 0},
        "Higher (+50+)": {"games": 0, "wins": 0, "draws": 0, "losses": 0},
    }
    endgames: dict[str, dict[str, int]] = defaultdict(
        lambda: {"games": 0, "wins": 0, "draws": 0, "losses": 0}
    )

    # Cap endgame PGN parsing to most recent 400 games to stay snappy
    for idx, (end_time, res, p_rating, o_rating, ply_count, pgn_text) in enumerate(rows):
        key = "wins" if res == "win" else "draws" if res == "draw" else "losses"

        if end_time is not None:
            b = tod_counts[_time_of_day_bucket(end_time.hour)]
            b["games"] += 1
            b[key] += 1

        if p_rating > 0 and o_rating > 0:
            diff = o_rating - p_rating
            band_name = (
                "Higher (+50+)"
                if diff >= 50
                else "Lower (-50+)"
                if diff <= -50
                else "Equal (±50)"
            )
            ob = opp_bands[band_name]
            ob["games"] += 1
            ob[key] += 1

        if idx < 400 and ply_count >= 40:
            eg = _classify_endgame(pgn_text, ply_count)
            if eg:
                eb = endgames[eg]
                eb["games"] += 1
                eb[key] += 1

    def _serialize(mapping: dict[str, dict[str, int]]) -> list[dict]:
        return [
            {
                "label": label,
                "games": c["games"],
                "wins": c["wins"],
                "draws": c["draws"],
                "losses": c["losses"],
                "win_rate": _rate(c["wins"], c["games"]),
            }
            for label, c in mapping.items()
        ]

    eg_list = sorted(
        _serialize(dict(endgames)), key=lambda x: -x["games"]
    )
    return {
        "time_of_day": _serialize(tod_counts),
        "opponent_bands": _serialize(opp_bands),
        "endgames": eg_list,
    }
