"""Analytics endpoints over a player's games."""

from __future__ import annotations

import httpx
from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.games import game_filter_params
from app.api.players import resolve_player
from app.db.session import get_db
from app.schemas import (
    OpeningStatOut,
    OpeningTreeOut,
    OverviewAnalyticsOut,
    StudyPlanOut,
    TimeManagementOut,
)
from app.services.analytics import (
    STARTING_FEN_KEY,
    GameFilters,
    get_opening_tree,
    get_openings,
    get_overview,
    get_time_management,
)
from app.services.advanced_analytics import get_advanced_analytics
from app.services.study_plan import build_study_plan

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/theory")
async def opening_theory(
    fen: str = Query(...),
    source: str = Query("lichess", pattern="^(lichess|masters)$"),
) -> dict:
    """Proxy Lichess public Opening Explorer (Club or Masters) for theory comparison."""
    base = (
        "https://explorer.lichess.ovh/masters"
        if source == "masters"
        else "https://explorer.lichess.ovh/lichess"
    )
    params: dict[str, str] = {"fen": fen, "moves": "8"}
    if source == "lichess":
        params["speeds"] = "blitz,rapid,classical"
        params["ratings"] = "1400,1600,1800,2000"
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(base, params=params)
            if resp.status_code != 200:
                return {"opening": None, "moves": [], "available": False}
            data = resp.json()
            moves = []
            for m in (data.get("moves") or [])[:8]:
                w = int(m.get("white", 0))
                d = int(m.get("draws", 0))
                b = int(m.get("black", 0))
                tot = w + d + b
                moves.append(
                    {
                        "san": m.get("san", ""),
                        "uci": m.get("uci", ""),
                        "games": tot,
                        "white_pct": round(w / tot * 100, 1) if tot else 0.0,
                        "draw_pct": round(d / tot * 100, 1) if tot else 0.0,
                        "black_pct": round(b / tot * 100, 1) if tot else 0.0,
                    }
                )
            return {
                "opening": data.get("opening"),
                "moves": moves,
                "available": True,
            }
    except Exception:
        return {"opening": None, "moves": [], "available": False}


@router.get("/{username}/overview", response_model=OverviewAnalyticsOut)
async def overview(
    username: str,
    filters: GameFilters = Depends(game_filter_params),
    session: AsyncSession = Depends(get_db),
) -> OverviewAnalyticsOut:
    player = await resolve_player(session, username)
    return await get_overview(session, player.id, filters)


@router.get("/{username}/openings", response_model=list[OpeningStatOut])
async def openings(
    username: str,
    limit: int | None = Query(None, ge=1, le=500),
    filters: GameFilters = Depends(game_filter_params),
    session: AsyncSession = Depends(get_db),
) -> list[OpeningStatOut]:
    player = await resolve_player(session, username)
    stats = await get_openings(session, player.id, filters)
    if limit is not None:
        stats = stats[:limit]
    return stats


@router.get("/{username}/opening-tree", response_model=OpeningTreeOut)
async def opening_tree(
    username: str,
    fen_key: str = Query(STARTING_FEN_KEY),
    filters: GameFilters = Depends(game_filter_params),
    session: AsyncSession = Depends(get_db),
) -> OpeningTreeOut:
    player = await resolve_player(session, username)
    return await get_opening_tree(session, player.id, fen_key, filters)


@router.get("/{username}/time-management", response_model=TimeManagementOut)
async def time_management(
    username: str,
    filters: GameFilters = Depends(game_filter_params),
    session: AsyncSession = Depends(get_db),
) -> TimeManagementOut:
    player = await resolve_player(session, username)
    return await get_time_management(session, player.id, filters)


@router.get("/{username}/study-plan", response_model=StudyPlanOut)
async def study_plan(
    username: str,
    filters: GameFilters = Depends(game_filter_params),
    session: AsyncSession = Depends(get_db),
) -> StudyPlanOut:
    player = await resolve_player(session, username)
    return await build_study_plan(session, player.id, player.username, filters)


@router.get("/{username}/advanced")
async def advanced_analytics(
    username: str,
    filters: GameFilters = Depends(game_filter_params),
    session: AsyncSession = Depends(get_db),
) -> dict:
    player = await resolve_player(session, username)
    return await get_advanced_analytics(session, player.id, filters)
