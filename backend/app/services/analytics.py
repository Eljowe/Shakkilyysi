from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import EngineAnalysis, Game, GamePosition
from app.services.pgn_parser import extract_pgn_clocks
from app.schemas import (
    ColorStatsOut,
    OpeningStatOut,
    OpeningTreeNodeOut,
    OpeningTreeOut,
    OverviewAnalyticsOut,
    PhaseAccuracyOut,
    PhaseTimeStatOut,
    RatingPointOut,
    TerminationBreakdownOut,
    TimeClassStatsOut,
    TimeManagementOut,
    TiltBucketOut,
)

STARTING_FEN_KEY = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"

TILT_KEYS = ("0", "1", "2", "3+")
TILT_SESSION_GAP = timedelta(hours=2)


@dataclass(slots=True)
class GameFilters:
    color: str | None = None
    time_class: str | None = None
    rated: bool | None = None
    date_from: datetime | None = None
    date_to: datetime | None = None
    result: str | None = None
    eco: str | None = None
    search: str | None = None


def build_filters(player_id: int, filters: GameFilters | None) -> list[Any]:
    clauses: list[Any] = [Game.player_id == player_id]
    if filters is None:
        return clauses
    if filters.color:
        clauses.append(Game.player_color == filters.color)
    if filters.time_class:
        clauses.append(Game.time_class == filters.time_class)
    if filters.rated is not None:
        clauses.append(Game.rated == filters.rated)
    if filters.result:
        clauses.append(Game.result == filters.result)
    if filters.eco:
        clauses.append(func.upper(Game.eco) == filters.eco.upper())
    if filters.date_from is not None:
        clauses.append(Game.end_time >= filters.date_from)
    if filters.date_to is not None:
        clauses.append(Game.end_time <= filters.date_to)
    if filters.search:
        pattern = f"%{filters.search}%"
        clauses.append(
            or_(
                Game.opponent_username.ilike(pattern),
                Game.opening_name.ilike(pattern),
                Game.eco.ilike(pattern),
            )
        )
    return clauses


def _rate(part: int, total: int) -> float:
    if not total:
        return 0.0
    return round(part / total * 100, 2)


def _color_stats(wins: int, draws: int, losses: int, games: int) -> ColorStatsOut:
    return ColorStatsOut(
        games=games,
        wins=wins,
        draws=draws,
        losses=losses,
        win_rate=_rate(wins, games),
        draw_rate=_rate(draws, games),
        loss_rate=_rate(losses, games),
    )


async def get_overview(
    session: AsyncSession,
    player_id: int,
    filters: GameFilters | None = None,
) -> OverviewAnalyticsOut:
    clauses = build_filters(player_id, filters)
    result = await session.execute(
        select(
            Game.end_time,
            Game.time_class,
            Game.player_color,
            Game.result,
            Game.termination,
            Game.player_rating,
            Game.opponent_rating,
        )
        .where(*clauses)
        .order_by(Game.end_time.asc())
    )
    rows = result.all()

    totals = {"win": 0, "draw": 0, "loss": 0}
    color_counts = {
        "white": {"win": 0, "draw": 0, "loss": 0},
        "black": {"win": 0, "draw": 0, "loss": 0},
    }
    won_by: dict[str, int] = {}
    lost_by: dict[str, int] = {}
    time_classes: dict[str, dict[str, int]] = {}
    rating_history: list[RatingPointOut] = []
    tilt_counts = {
        key: {"win": 0, "draw": 0, "loss": 0, "games": 0} for key in TILT_KEYS
    }

    consecutive_losses = 0
    prev_end_time: datetime | None = None
    for row in rows:
        end_time, time_class, player_color, game_result, termination, player_rating, _ = row
        if (
            prev_end_time is not None
            and end_time is not None
            and (end_time - prev_end_time) > TILT_SESSION_GAP
        ):
            consecutive_losses = 0
        prev_end_time = end_time

        outcome = game_result if game_result in totals else "loss"
        totals[outcome] += 1

        color_bucket = color_counts.setdefault(
            player_color, {"win": 0, "draw": 0, "loss": 0}
        )
        color_bucket[outcome] += 1

        time_bucket = time_classes.setdefault(
            time_class, {"win": 0, "draw": 0, "loss": 0}
        )
        time_bucket[outcome] += 1

        if outcome == "win":
            won_by[termination] = won_by.get(termination, 0) + 1
        elif outcome == "loss":
            lost_by[termination] = lost_by.get(termination, 0) + 1

        rating_history.append(
            RatingPointOut(
                end_time=end_time,
                rating=player_rating,
                time_class=time_class,
                result=outcome,
            )
        )

        tilt_key = "3+" if consecutive_losses >= 3 else str(consecutive_losses)
        tilt_bucket = tilt_counts[tilt_key]
        tilt_bucket["games"] += 1
        tilt_bucket[outcome] += 1

        consecutive_losses = consecutive_losses + 1 if outcome == "loss" else 0

    total_games = len(rows)
    color_split = {
        color: _color_stats(
            counts["win"],
            counts["draw"],
            counts["loss"],
            counts["win"] + counts["draw"] + counts["loss"],
        )
        for color, counts in color_counts.items()
    }
    time_class_breakdown = {
        time_class: TimeClassStatsOut(
            **_color_stats(
                counts["win"],
                counts["draw"],
                counts["loss"],
                counts["win"] + counts["draw"] + counts["loss"],
            ).model_dump()
        )
        for time_class, counts in time_classes.items()
    }
    tilt_stats = {
        key: TiltBucketOut(
            games=counts["games"],
            wins=counts["win"],
            draws=counts["draw"],
            losses=counts["loss"],
            win_rate=_rate(counts["win"], counts["games"]),
        )
        for key, counts in tilt_counts.items()
    }

    return OverviewAnalyticsOut(
        total_games=total_games,
        wins=totals["win"],
        draws=totals["draw"],
        losses=totals["loss"],
        win_rate=_rate(totals["win"], total_games),
        draw_rate=_rate(totals["draw"], total_games),
        loss_rate=_rate(totals["loss"], total_games),
        color_split=color_split,
        termination_breakdown=TerminationBreakdownOut(
            won_by=won_by, lost_by=lost_by
        ),
        time_class_breakdown=time_class_breakdown,
        rating_history=rating_history,
        tilt_stats=tilt_stats,
    )


async def get_openings(
    session: AsyncSession,
    player_id: int,
    filters: GameFilters | None = None,
    limit: int | None = None,
) -> list[OpeningStatOut]:
    clauses = build_filters(player_id, filters)
    result = await session.execute(
        select(
            Game.player_color,
            Game.eco,
            Game.opening_name,
            func.count().label("games"),
            func.sum(case((Game.result == "win", 1), else_=0)).label("wins"),
            func.sum(case((Game.result == "draw", 1), else_=0)).label("draws"),
            func.sum(case((Game.result == "loss", 1), else_=0)).label("losses"),
            func.avg(Game.opponent_rating).label("avg_opponent_rating"),
            func.avg(Game.ply_count).label("avg_ply"),
        )
        .where(*clauses)
        .group_by(Game.player_color, Game.eco, Game.opening_name)
    )
    rows = result.all()

    stats: list[OpeningStatOut] = []
    for (
        player_color,
        eco,
        opening_name,
        games,
        wins,
        draws,
        losses,
        avg_opponent_rating,
        avg_ply,
    ) in rows:
        games = int(games or 0)
        wins = int(wins or 0)
        draws = int(draws or 0)
        losses = int(losses or 0)
        avg_opp = float(avg_opponent_rating or 0.0)
        perf_rating = (
            round(avg_opp + 400.0 * (wins - losses) / games)
            if games > 0 and avg_opp > 0
            else None
        )
        stats.append(
            OpeningStatOut(
                player_color=player_color,
                eco=eco,
                opening_name=opening_name,
                games=games,
                wins=wins,
                draws=draws,
                losses=losses,
                win_rate=_rate(wins, games),
                draw_rate=_rate(draws, games),
                loss_rate=_rate(losses, games),
                avg_opponent_rating=round(avg_opp, 2),
                avg_ply=round(float(avg_ply or 0.0), 2),
                performance_rating=perf_rating,
            )
        )

    stats.sort(key=lambda item: (-item.games, item.opening_name or ""))
    if limit is not None:
        stats = stats[:limit]
    return stats


async def get_opening_tree(
    session: AsyncSession,
    player_id: int,
    fen_key: str = STARTING_FEN_KEY,
    filters: GameFilters | None = None,
) -> OpeningTreeOut:
    clauses = build_filters(player_id, filters)
    position_clauses = [*clauses, GamePosition.fen_key == fen_key]

    total_games = await session.scalar(
        select(func.count(func.distinct(GamePosition.game_id)))
        .select_from(GamePosition)
        .join(Game, GamePosition.game_id == Game.id)
        .where(*position_clauses)
    )

    result = await session.execute(
        select(
            GamePosition.move_san,
            GamePosition.move_uci,
            func.count(func.distinct(GamePosition.game_id)).label("games"),
            func.sum(case((Game.result == "win", 1), else_=0)).label("wins"),
            func.sum(case((Game.result == "draw", 1), else_=0)).label("draws"),
            func.sum(case((Game.result == "loss", 1), else_=0)).label("losses"),
            func.avg(Game.opponent_rating).label("avg_opponent_rating"),
        )
        .select_from(GamePosition)
        .join(Game, GamePosition.game_id == Game.id)
        .where(*position_clauses)
        .group_by(GamePosition.move_san, GamePosition.move_uci)
    )
    rows = result.all()

    nodes: list[OpeningTreeNodeOut] = []
    for (
        move_san,
        move_uci,
        games,
        wins,
        draws,
        losses,
        avg_opponent_rating,
    ) in rows:
        games = int(games or 0)
        wins = int(wins or 0)
        draws = int(draws or 0)
        losses = int(losses or 0)
        nodes.append(
            OpeningTreeNodeOut(
                move_san=move_san,
                move_uci=move_uci,
                games=games,
                wins=wins,
                draws=draws,
                losses=losses,
                win_rate=_rate(wins, games),
                avg_opponent_rating=round(float(avg_opponent_rating or 0.0), 2),
            )
        )

    nodes.sort(key=lambda item: (-item.games, item.move_san))
    return OpeningTreeOut(
        fen_key=fen_key,
        total_games=int(total_games or 0),
        moves=nodes,
    )


async def get_time_management(
    session: AsyncSession,
    player_id: int,
    filters: GameFilters | None = None,
) -> TimeManagementOut:
    """Compute phase time usage, time-trouble winrates, impulsive moves & phase accuracy."""
    clauses = build_filters(player_id, filters)

    game_rows = (
        await session.execute(
            select(
                Game.id,
                Game.player_color,
                Game.result,
                Game.time_control,
                Game.pgn,
            ).where(*clauses)
        )
    ).all()
    if not game_rows:
        return TimeManagementOut(
            total_games_with_clocks=0,
            phase_times=[],
            time_trouble_games=0,
            time_trouble_win_rate=None,
            comfortable_clock_win_rate=None,
            impulsive_moves=0,
            total_timed_moves=0,
            impulsive_move_rate=0.0,
            phase_accuracy=PhaseAccuracyOut(analyzed_games=0),
        )

    phase_totals: dict[str, list[float]] = {
        "opening": [],
        "middlegame": [],
        "endgame": [],
    }
    games_with_clocks = 0
    tt_games = 0
    tt_wins = 0
    comfort_games = 0
    comfort_wins = 0
    impulsive_moves = 0
    total_timed_moves = 0

    for _gid, player_color, res, time_control, pgn_text in game_rows:
        clocks = extract_pgn_clocks(pgn_text or "", time_control or "")
        player_clocks = [c for c in clocks if c[1] == player_color]
        if not player_clocks:
            continue

        games_with_clocks += 1
        min_clk = min(clk_rem for _, _, clk_rem, _ in player_clocks)
        if min_clk < 30.0:
            tt_games += 1
            if res == "win":
                tt_wins += 1
        else:
            comfort_games += 1
            if res == "win":
                comfort_wins += 1

        for ply, _c, clk_rem, spent in player_clocks:
            if spent is None:
                continue
            total_timed_moves += 1
            if ply <= 20:
                phase_totals["opening"].append(spent)
            elif ply <= 60:
                phase_totals["middlegame"].append(spent)
            else:
                phase_totals["endgame"].append(spent)

            if spent < 3.0 and clk_rem > 60.0:
                impulsive_moves += 1

    phase_times = [
        PhaseTimeStatOut(
            phase=phase,  # type: ignore[arg-type]
            moves=len(vals),
            avg_time_spent_sec=round(sum(vals) / len(vals), 2) if vals else 0.0,
        )
        for phase, vals in phase_totals.items()
        if vals
    ]

    analysis_rows = (
        await session.execute(
            select(EngineAnalysis, Game.result)
            .join(Game, EngineAnalysis.game_id == Game.id)
            .where(*clauses)
        )
    ).all()

    if analysis_rows:
        acpls = [ea.acpl for ea, _ in analysis_rows]
        op_acpls = [ea.opening_acpl for ea, _ in analysis_rows if ea.opening_acpl is not None]
        mid_acpls = [
            ea.middlegame_acpl for ea, _ in analysis_rows if ea.middlegame_acpl is not None
        ]
        end_acpls = [
            ea.endgame_acpl for ea, _ in analysis_rows if ea.endgame_acpl is not None
        ]
        win_reached = sum(1 for ea, _ in analysis_rows if ea.reached_winning)
        win_converted = sum(
            1 for ea, res in analysis_rows if ea.reached_winning and res == "win"
        )
        lose_reached = sum(1 for ea, _ in analysis_rows if ea.reached_losing)
        lose_saved = sum(
            1
            for ea, res in analysis_rows
            if ea.reached_losing and res in ("win", "draw")
        )
        phase_acc = PhaseAccuracyOut(
            analyzed_games=len(analysis_rows),
            avg_acpl=round(sum(acpls) / len(acpls), 1),
            opening_acpl=round(sum(op_acpls) / len(op_acpls), 1) if op_acpls else None,
            middlegame_acpl=round(sum(mid_acpls) / len(mid_acpls), 1) if mid_acpls else None,
            endgame_acpl=round(sum(end_acpls) / len(end_acpls), 1) if end_acpls else None,
            total_blunders=sum(ea.blunders for ea, _ in analysis_rows),
            total_mistakes=sum(ea.mistakes for ea, _ in analysis_rows),
            total_inaccuracies=sum(ea.inaccuracies for ea, _ in analysis_rows),
            winning_positions_reached=win_reached,
            conversion_rate=_rate(win_converted, win_reached) if win_reached else None,
            losing_positions_reached=lose_reached,
            save_rate=_rate(lose_saved, lose_reached) if lose_reached else None,
        )
    else:
        phase_acc = PhaseAccuracyOut(analyzed_games=0)

    return TimeManagementOut(
        total_games_with_clocks=games_with_clocks,
        phase_times=phase_times,
        time_trouble_games=tt_games,
        time_trouble_win_rate=_rate(tt_wins, tt_games) if tt_games else None,
        comfortable_clock_win_rate=_rate(comfort_wins, comfort_games)
        if comfort_games
        else None,
        impulsive_moves=impulsive_moves,
        total_timed_moves=total_timed_moves,
        impulsive_move_rate=_rate(impulsive_moves, total_timed_moves),
        phase_accuracy=phase_acc,
    )
