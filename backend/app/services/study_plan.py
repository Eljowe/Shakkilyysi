"""Data-driven Strengths, Weaknesses, and Study Plan generator."""

from __future__ import annotations

from dataclasses import replace
import math
from urllib.parse import quote, urlencode

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import PersonalPuzzle
from app.schemas import InsightItemOut, StudyPlanOut, StudyRecommendationOut
from app.services.analytics import (
    GameFilters,
    get_openings,
    get_overview,
    get_time_management,
)


def _pct(val: float) -> str:
    """Format a 0..100 percentage value cleanly with one decimal place."""
    return f"{val:.1f}%"


async def build_study_plan(
    session: AsyncSession,
    player_id: int,
    username: str,
    filters: GameFilters | None = None,
) -> StudyPlanOut:
    """Synthesize synced games, opening stats, clocks, tilt, and Stockfish data."""
    # Never filter Study Plan by a single result (W/D/L) — all outcomes are required to compute winrates
    clean_filters = replace(filters, result=None) if filters is not None else None
    overview = await get_overview(session, player_id, clean_filters)
    openings = await get_openings(session, player_id, clean_filters)
    time_mgmt = await get_time_management(session, player_id, clean_filters)

    puzzle_count = int(
        (
            await session.scalar(
                select(func.count())
                .select_from(PersonalPuzzle)
                .where(PersonalPuzzle.player_id == player_id)
            )
        )
        or 0
    )

    strengths: list[InsightItemOut] = []
    weaknesses: list[InsightItemOut] = []
    recommendations: list[StudyRecommendationOut] = []

    encoded_user = quote(username)
    extra_params: dict[str, str] = {}
    if clean_filters and clean_filters.time_class:
        extra_params["time_class"] = clean_filters.time_class
    if clean_filters and clean_filters.date_from is not None:
        extra_params["date_from"] = clean_filters.date_from.isoformat()
    extra_qs = f"&{urlencode(extra_params)}" if extra_params else ""
    extra_qs_first = f"?{urlencode(extra_params)}" if extra_params else ""

    if overview.total_games >= 100:
        min_opening_sample = min(15, max(6, round(overview.total_games * 0.02)))
    elif overview.total_games >= 30:
        min_opening_sample = 5
    else:
        min_opening_sample = 2

    # 1. Opening strengths & leaks — aggregate by (player_color, eco) so numbers match Explorer/Dashboard ECO filters 1:1
    eco_buckets: dict[tuple[str, str], dict[str, object]] = {}
    for op in openings:
        if not op.eco:
            continue
        eco_code = op.eco.upper()
        key = (op.player_color, eco_code)
        bucket = eco_buckets.get(key)
        if bucket is None:
            bucket = {
                "player_color": op.player_color,
                "eco": eco_code,
                "top_name": op.opening_name or eco_code,
                "top_name_games": 0,
                "games": 0,
                "wins": 0,
                "draws": 0,
                "losses": 0,
                "opp_sum": 0.0,
            }
            eco_buckets[key] = bucket
        bucket["games"] = int(bucket["games"]) + op.games
        bucket["wins"] = int(bucket["wins"]) + op.wins
        bucket["draws"] = int(bucket["draws"]) + op.draws
        bucket["losses"] = int(bucket["losses"]) + op.losses
        bucket["opp_sum"] = float(bucket["opp_sum"]) + op.avg_opponent_rating * op.games
        if op.games > int(bucket["top_name_games"]) and op.opening_name:
            base_name = op.opening_name.split(":")[0].strip() or op.opening_name
            bucket["top_name"] = base_name
            bucket["top_name_games"] = op.games

    meaningful_openings = []
    for b in eco_buckets.values():
        g = int(b["games"])
        if g < min_opening_sample:
            continue
        w = int(b["wins"])
        wr = round(w / g * 100.0, 2)
        meaningful_openings.append(
            {
                "player_color": str(b["player_color"]),
                "eco": str(b["eco"]),
                "name": str(b["top_name"]),
                "games": g,
                "wins": w,
                "draws": int(b["draws"]),
                "losses": int(b["losses"]),
                "win_rate": wr,
                "avg_opp": float(b["opp_sum"]) / g if g else 0.0,
            }
        )

    if meaningful_openings:
        # Rank by impact = |win_rate - 50| * sqrt(games) so high-volume openings beat small-sample flukes
        best_openings = sorted(
            [o for o in meaningful_openings if o["win_rate"] >= 55.0],
            key=lambda o: -(o["win_rate"] - 50.0) * math.sqrt(o["games"]),
        )
        worst_openings = sorted(
            [o for o in meaningful_openings if o["win_rate"] <= 45.0],
            key=lambda o: -(50.0 - o["win_rate"]) * math.sqrt(o["games"]),
        )

        for op in best_openings[:2]:
            name = op["name"]
            eco = op["eco"]
            color = op["player_color"]
            strengths.append(
                InsightItemOut(
                    category="Opening",
                    title=f"Strong {color} weapon: {name} ({eco})",
                    detail=(
                        f"You score {op['wins']}W-{op['draws']}D-{op['losses']}L "
                        f"across {op['games']} games (avg opp {round(op['avg_opp'])})."
                    ),
                    metric=f"{_pct(op['win_rate'])} win",
                    eco=eco,
                    color=color,
                )
            )

        for op in worst_openings[:2]:
            name = op["name"]
            eco = op["eco"]
            color = op["player_color"]
            weaknesses.append(
                InsightItemOut(
                    category="Opening",
                    title=f"Opening leak as {color}: {name} ({eco})",
                    detail=(
                        f"Only {op['wins']} wins in {op['games']} games "
                        f"({op['losses']} losses, avg opp {round(op['avg_opp'])})."
                    ),
                    metric=f"{_pct(op['win_rate'])} win",
                    eco=eco,
                    color=color,
                )
            )
            recommendations.append(
                StudyRecommendationOut(
                    priority="high",
                    title=f"Patch your {color} repertoire in {name}",
                    rationale=(
                        f"This is one of your biggest opening leaks ({_pct(op['win_rate'])} win "
                        f"across {op['games']} games). Trace your moves in this opening in the "
                        f"Opening Explorer or review your losses."
                    ),
                    action_label=f"Explore {eco}",
                    action_route=(
                        f"/player/{encoded_user}/explorer"
                        f"?color={color}&eco={quote(eco)}{extra_qs}"
                    ),
                )
            )

    # 2. Color balance (White vs Black) — skip when user already filtered to a single color
    white_stats = overview.color_split.get("white")
    black_stats = overview.color_split.get("black")
    if (
        not (clean_filters and clean_filters.color)
        and white_stats
        and black_stats
        and white_stats.games >= 5
        and black_stats.games >= 5
    ):
        gap = white_stats.win_rate - black_stats.win_rate
        if gap >= 8.0:
            weaknesses.append(
                InsightItemOut(
                    category="Color balance",
                    title="Noticeable drop playing Black",
                    detail=(
                        f"You win {_pct(white_stats.win_rate)} with White vs. "
                        f"{_pct(black_stats.win_rate)} with Black."
                    ),
                    metric=f"-{gap:.1f}%",
                    color="black",
                )
            )
            recommendations.append(
                StudyRecommendationOut(
                    priority="medium",
                    title="Solidify your main Black responses to 1.e4 and 1.d4",
                    rationale=(
                        f"Closing the {gap:.1f}-point gap between White and Black "
                        f"is one of the highest-leverage rating gains available."
                    ),
                    action_label="Explore Black repertoire",
                    action_route=f"/player/{encoded_user}/explorer?color=black{extra_qs}",
                )
            )
        elif gap <= -8.0:
            strengths.append(
                InsightItemOut(
                    category="Color balance",
                    title="Unusually strong with the Black pieces",
                    detail=(
                        f"You outperform with Black ({_pct(black_stats.win_rate)}) "
                        f"compared to White ({_pct(white_stats.win_rate)})."
                    ),
                    metric=f"{_pct(black_stats.win_rate)} Black",
                    color="black",
                )
            )

    # 3. Tilt / Losing streak resilience
    fresh = overview.tilt_stats.get("0")
    streak2 = overview.tilt_stats.get("2")
    streak3 = overview.tilt_stats.get("3+")
    tilt_games = (streak2.games if streak2 else 0) + (streak3.games if streak3 else 0)
    tilt_wins = (streak2.wins if streak2 else 0) + (streak3.wins if streak3 else 0)
    if fresh and fresh.games >= 5 and tilt_games >= 4:
        tilt_wr = (tilt_wins / tilt_games) * 100.0
        if fresh.win_rate - tilt_wr >= 8.0:
            weaknesses.append(
                InsightItemOut(
                    category="Mindset & tilt",
                    title="Winrate drops sharply during losing streaks",
                    detail=(
                        f"You win {_pct(fresh.win_rate)} when fresh, but drop to "
                        f"{_pct(tilt_wr)} after 2+ consecutive losses ({tilt_games} games)."
                    ),
                    metric=f"{_pct(tilt_wr)} on tilt",
                )
            )
            recommendations.append(
                StudyRecommendationOut(
                    priority="high",
                    title="Adopt a strict 2-loss stop-rule",
                    rationale=(
                        f"Playing through losing streaks is costing you significant rating "
                        f"({_pct(tilt_wr)} vs. {_pct(fresh.win_rate)} fresh). Switch to puzzle review "
                        f"or take a 15-minute break after two losses in a row."
                    ),
                    action_label="Practice puzzles instead",
                    action_route=f"/player/{encoded_user}/puzzles",
                )
            )
        elif tilt_wr >= fresh.win_rate - 3.0:
            strengths.append(
                InsightItemOut(
                    category="Mindset & tilt",
                    title="Composure after losses",
                    detail=(
                        f"Your winrate holds steady at {_pct(tilt_wr)} even after 2+ losses "
                        f"(vs. {_pct(fresh.win_rate)} fresh)."
                    ),
                    metric=f"{_pct(tilt_wr)} streak",
                )
            )

    # 4. Termination & Clock management
    lost_by = overview.termination_breakdown.lost_by
    if overview.losses >= 5:
        timeout_losses = lost_by.get("timeout", 0)
        timeout_share = (timeout_losses / overview.losses) * 100.0
        if timeout_share >= 25.0:
            weaknesses.append(
                InsightItemOut(
                    category="Time management",
                    title="Frequent losses on time",
                    detail=(
                        f"{timeout_losses} of your {overview.losses} losses ended by timeout."
                    ),
                    metric=f"{_pct(timeout_share)} of losses",
                )
            )
            recommendations.append(
                StudyRecommendationOut(
                    priority="medium",
                    title="Speed up opening & early middlegame decisions",
                    rationale=(
                        f"{_pct(timeout_share)} of your losses are timeouts. "
                        f"Consider playing with increment (e.g. 5+3 or 10+5) and setting a clock check at move 15."
                    ),
                    action_label="Review lost games",
                    action_route=f"/player/{encoded_user}?result=loss{extra_qs}",
                )
            )

    if (
        time_mgmt.time_trouble_win_rate is not None
        and time_mgmt.comfortable_clock_win_rate is not None
        and time_mgmt.time_trouble_games >= 4
    ):
        tt_gap = time_mgmt.comfortable_clock_win_rate - time_mgmt.time_trouble_win_rate
        if tt_gap >= 12.0:
            weaknesses.append(
                InsightItemOut(
                    category="Clock pressure",
                    title="Accuracy collapses under 30 seconds",
                    detail=(
                        f"Winrate falls from {_pct(time_mgmt.comfortable_clock_win_rate)} "
                        f"with comfortable time to {_pct(time_mgmt.time_trouble_win_rate)} in time trouble."
                    ),
                    metric=f"{_pct(time_mgmt.time_trouble_win_rate)} <30s",
                )
            )
        elif time_mgmt.time_trouble_win_rate >= 52.0:
            strengths.append(
                InsightItemOut(
                    category="Clock pressure",
                    title="Strong practical play in time scrambles",
                    detail=(
                        f"You still win {_pct(time_mgmt.time_trouble_win_rate)} of games "
                        f"where your clock drops below 30 seconds."
                    ),
                    metric=f"{_pct(time_mgmt.time_trouble_win_rate)} <30s",
                )
            )

    if time_mgmt.total_timed_moves >= 40 and time_mgmt.impulsive_move_rate >= 30.0:
        weaknesses.append(
            InsightItemOut(
                category="Decision speed",
                title="Moving too quickly with plenty of time",
                detail=(
                    f"{_pct(time_mgmt.impulsive_move_rate)} of your timed moves were played "
                    f"in under 3 seconds while you still had over 1 minute left."
                ),
                metric=f"{_pct(time_mgmt.impulsive_move_rate)} fast",
            )
        )
        recommendations.append(
            StudyRecommendationOut(
                priority="medium",
                title="Pause 5 seconds before captures and pawn breaks",
                rationale=(
                    "You have spare clock when making fast moves. Doing a quick blunder-check "
                    "(checks, captures, threats) before moving will cut tactical oversights."
                ),
                action_label="Review lowest-accuracy games",
                action_route=f"/player/{encoded_user}?sort=accuracy_asc{extra_qs}",
            )
        )

    # 5. Engine phase accuracy, conversion & puzzles
    acc = time_mgmt.phase_accuracy
    if acc.analyzed_games > 0:
        if acc.conversion_rate is not None and acc.winning_positions_reached >= 3:
            if acc.conversion_rate >= 75.0:
                strengths.append(
                    InsightItemOut(
                        category="Technique",
                        title="Reliable conversion of winning positions",
                        detail=(
                            f"You convert {_pct(acc.conversion_rate)} of games where you reach +3 or better."
                        ),
                        metric=f"{_pct(acc.conversion_rate)} conv.",
                    )
                )
            elif acc.conversion_rate <= 55.0:
                weaknesses.append(
                    InsightItemOut(
                        category="Technique",
                        title="Letting winning positions slip",
                        detail=(
                            f"You only convert {_pct(acc.conversion_rate)} of games where you reach +3 or better."
                        ),
                        metric=f"{_pct(acc.conversion_rate)} conv.",
                    )
                )
                recommendations.append(
                    StudyRecommendationOut(
                        priority="high",
                        title="Practice converting winning endgames & simplifying",
                        rationale=(
                            f"Converting more of your +3 positions (currently {_pct(acc.conversion_rate)}) "
                            f"turns already-earned advantages into rating points."
                        ),
                        action_label="Drill blunder puzzles",
                        action_route=f"/player/{encoded_user}/puzzles",
                    )
                )

        # Compare phase ACPL if available
        phases = [
            ("Opening", acc.opening_acpl),
            ("Middlegame", acc.middlegame_acpl),
            ("Endgame", acc.endgame_acpl),
        ]
        valid_phases = [(p, v) for p, v in phases if v is not None]
        if len(valid_phases) >= 2:
            worst_phase, worst_val = max(valid_phases, key=lambda x: x[1])
            best_phase, best_val = min(valid_phases, key=lambda x: x[1])
            if worst_val - best_val >= 15:
                weaknesses.append(
                    InsightItemOut(
                        category="Game phase",
                        title=f"{worst_phase} accuracy lags behind {best_phase.lower()}",
                        detail=(
                            f"Average centipawn loss is {worst_val} in the {worst_phase.lower()} "
                            f"vs. {best_val} in the {best_phase.lower()}."
                        ),
                        metric=f"{worst_val} ACPL",
                    )
                )
                recommendations.append(
                    StudyRecommendationOut(
                        priority="medium",
                        title=f"Focus study time on {worst_phase.lower()} fundamentals",
                        rationale=(
                            f"Your {worst_phase.lower()} ACPL ({worst_val}) is your highest-error phase."
                        ),
                        action_label="Review analyzed games",
                        action_route=f"/player/{encoded_user}{extra_qs_first}",
                    )
                )
    else:
        recommendations.append(
            StudyRecommendationOut(
                priority="low",
                title="Run batch Stockfish review on your recent games",
                rationale=(
                    "Engine analysis unlocks phase-by-phase accuracy (opening/middlegame/endgame), "
                    "conversion rates, and auto-generated personal blunder puzzles."
                ),
                action_label="Go to dashboard",
                action_route=f"/player/{encoded_user}",
            )
        )

    if puzzle_count > 0:
        motif_rows = (
            await session.execute(
                select(PersonalPuzzle.motif, func.count(PersonalPuzzle.id))
                .where(
                    PersonalPuzzle.player_id == player_id,
                    PersonalPuzzle.motif.is_not(None),
                )
                .group_by(PersonalPuzzle.motif)
                .order_by(func.count(PersonalPuzzle.id).desc())
            )
        ).all()
        motif_labels = {
            "hanging_piece": "hanging pieces",
            "fork": "missed forks",
            "missed_mate": "missed checkmates",
            "back_rank": "back-rank threats",
            "allowed_mate": "mating attacks allowed",
            "pin_or_skewer": "pins & skewers",
            "tactical_blunder": "tactical oversights",
        }
        top_motif_text = ""
        if motif_rows:
            top_name = motif_labels.get(str(motif_rows[0][0]), str(motif_rows[0][0]))
            top_count = int(motif_rows[0][1])
            top_motif_text = f" Your most frequent pattern is {top_name} ({top_count}x)."
            weaknesses.append(
                InsightItemOut(
                    category="Tactical blind spot",
                    title=f"Recurring pattern: {top_name}",
                    detail=(
                        f"{top_count} of your {puzzle_count} extracted blunders involved {top_name}."
                    ),
                    metric=f"{top_count} blunders",
                )
            )
        recommendations.insert(
            0,
            StudyRecommendationOut(
                priority="high",
                title=f"Drill your {puzzle_count} personal blunder puzzles",
                rationale=(
                    "Replaying positions where you actually blundered is the fastest way "
                    f"to eliminate recurring tactical blind spots.{top_motif_text}"
                ),
                action_label="Start puzzle session",
                action_route=f"/player/{encoded_user}/puzzles",
            ),
        )

    # Sort recommendations high -> medium -> low
    order = {"high": 0, "medium": 1, "low": 2}
    recommendations.sort(key=lambda r: order[r.priority])

    return StudyPlanOut(
        username=username,
        games_analyzed_count=acc.analyzed_games,
        total_games=overview.total_games,
        strengths=strengths,
        weaknesses=weaknesses,
        recommendations=recommendations,
    )
