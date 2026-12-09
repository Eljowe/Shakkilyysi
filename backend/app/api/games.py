"""Game listing and detail endpoints."""

from __future__ import annotations

import json
import math
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.players import resolve_player
from app.db.models import EngineAnalysis, Game, GamePosition
from app.db.session import get_db
from app.schemas import (
    EngineAnalysisOut,
    GameDetailOut,
    GameSummaryOut,
    MoveEvalOut,
    MoveOut,
    PaginatedGamesOut,
)
from app.services.analytics import GameFilters, build_filters

router = APIRouter(tags=["games"])


async def game_filter_params(
    color: str | None = Query(None),
    time_class: str | None = Query(None),
    rated: bool | None = Query(None),
    result: str | None = Query(None),
    eco: str | None = Query(None),
    search: str | None = Query(None),
    date_from: datetime | None = Query(None),
    date_to: datetime | None = Query(None),
) -> GameFilters:
    return GameFilters(
        color=color,
        time_class=time_class,
        rated=rated,
        result=result,
        eco=eco,
        search=search,
        date_from=date_from,
        date_to=date_to,
    )


@router.get("/players/{username}/games", response_model=PaginatedGamesOut)
async def list_games(
    username: str,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    sort_by: str = Query(
        "newest",
        pattern="^(newest|oldest|lowest_opening_win_rate|highest_opening_win_rate|opponent_rating_desc|accuracy_asc)$",
    ),
    filters: GameFilters = Depends(game_filter_params),
    session: AsyncSession = Depends(get_db),
) -> PaginatedGamesOut:
    player = await resolve_player(session, username)
    conditions = build_filters(player.id, filters)

    total = (
        await session.execute(
            select(func.count()).select_from(Game).where(*conditions)
        )
    ).scalar_one()
    pages = math.ceil(total / page_size) if total else 0

    # Compute opening win rate using the same timeframe/mode filters (excluding result/eco/search)
    wr_filters = GameFilters(
        time_class=filters.time_class,
        rated=filters.rated,
        date_from=filters.date_from,
        date_to=filters.date_to,
    )
    wr_conditions = build_filters(player.id, wr_filters)
    opening_wr_subq = (
        select(
            Game.player_color.label("owr_color"),
            Game.eco.label("owr_eco"),
            (
                func.sum(case((Game.result == "win", 1.0), else_=0.0))
                / func.count(Game.id)
            ).label("opening_win_rate"),
        )
        .where(*wr_conditions, Game.eco.is_not(None))
        .group_by(Game.player_color, Game.eco)
        .subquery()
    )

    owr_col = opening_wr_subq.c.opening_win_rate
    stmt = (
        select(Game, owr_col)
        .outerjoin(
            opening_wr_subq,
            (Game.player_color == opening_wr_subq.c.owr_color)
            & (Game.eco == opening_wr_subq.c.owr_eco),
        )
        .where(*conditions)
    )

    if sort_by == "oldest":
        stmt = stmt.order_by(Game.end_time.asc(), Game.id.asc())
    elif sort_by == "lowest_opening_win_rate":
        stmt = stmt.order_by(
            owr_col.is_(None).asc(), owr_col.asc(), Game.end_time.desc()
        )
    elif sort_by == "highest_opening_win_rate":
        stmt = stmt.order_by(
            owr_col.is_(None).asc(), owr_col.desc(), Game.end_time.desc()
        )
    elif sort_by == "opponent_rating_desc":
        stmt = stmt.order_by(Game.opponent_rating.desc(), Game.end_time.desc())
    elif sort_by == "accuracy_asc":
        stmt = stmt.order_by(
            Game.chesscom_accuracy.is_(None).asc(),
            Game.chesscom_accuracy.asc(),
            Game.end_time.desc(),
        )
    else:
        stmt = stmt.order_by(Game.end_time.desc(), Game.id.desc())

    rows = (
        await session.execute(stmt.offset((page - 1) * page_size).limit(page_size))
    ).all()

    items = [
        GameSummaryOut(
            **GameSummaryOut.model_validate(game).model_dump(
                exclude={"opening_win_rate"}
            ),
            opening_win_rate=round(float(owr) * 100, 2) if owr is not None else None,
        )
        for game, owr in rows
    ]

    return PaginatedGamesOut(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
        pages=pages,
    )


@router.get("/games/{game_id}", response_model=GameDetailOut)
async def get_game(
    game_id: int, session: AsyncSession = Depends(get_db)
) -> GameDetailOut:
    game = await session.get(Game, game_id)
    if game is None:
        raise HTTPException(
            status_code=404, detail=f"Game {game_id} not found"
        )

    positions = (
        (
            await session.execute(
                select(GamePosition)
                .where(GamePosition.game_id == game_id)
                .order_by(GamePosition.ply.asc())
            )
        )
        .scalars()
        .all()
    )

    analysis_row = await session.scalar(
        select(EngineAnalysis).where(EngineAnalysis.game_id == game_id)
    )
    analysis_out: EngineAnalysisOut | None = None
    if analysis_row is not None:
        raw_evals = []
        try:
            raw_evals = json.loads(analysis_row.evals_json)
        except ValueError:
            raw_evals = []
        analysis_out = EngineAnalysisOut(
            game_id=analysis_row.game_id,
            depth=analysis_row.depth,
            engine_version=analysis_row.engine_version,
            evals=[MoveEvalOut(**item) for item in raw_evals],
            acpl=analysis_row.acpl,
            accuracy=analysis_row.accuracy,
            opening_acpl=analysis_row.opening_acpl,
            middlegame_acpl=analysis_row.middlegame_acpl,
            endgame_acpl=analysis_row.endgame_acpl,
            blunders=analysis_row.blunders,
            mistakes=analysis_row.mistakes,
            inaccuracies=analysis_row.inaccuracies,
        )

    return GameDetailOut(
        **GameSummaryOut.model_validate(game).model_dump(),
        pgn=game.pgn,
        positions=[MoveOut.model_validate(position) for position in positions],
        analysis=analysis_out,
    )
