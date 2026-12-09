"""Batch Stockfish analysis and personal blunder puzzle endpoints."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from app.api.players import resolve_player
from app.db.models import EngineAnalysis, Game, PersonalPuzzle
from app.db.session import get_db
from app.schemas import (
    BatchAnalysisRequest,
    BatchAnalysisStatusOut,
    ClientAnalysisSaveIn,
    EngineAnalysisOut,
    MoveEvalOut,
    PersonalPuzzleOut,
    PuzzleAttemptIn,
)
from app.services.engine_worker import (
    PositionEval,
    analysis_manager,
    build_analysis_from_evals,
)

router = APIRouter(tags=["analysis"])


@router.post(
    "/analysis/{username}/batch",
    response_model=BatchAnalysisStatusOut,
    status_code=202,
)
async def start_batch_analysis(
    username: str,
    body: BatchAnalysisRequest = BatchAnalysisRequest(),
    session: AsyncSession = Depends(get_db),
) -> BatchAnalysisStatusOut:
    await resolve_player(session, username)
    limit = max(1, min(100, body.limit))
    depth = max(8, min(22, body.depth))
    return await analysis_manager.start_batch(username, limit=limit, depth=depth)


@router.get("/analysis/{username}/status", response_model=BatchAnalysisStatusOut)
async def get_batch_status(username: str) -> BatchAnalysisStatusOut:
    return analysis_manager.get_status(username)


@router.get("/analysis/{username}/stream")
async def stream_batch_status(username: str) -> EventSourceResponse:
    key = username.strip().lower()

    async def event_generator() -> AsyncIterator[dict[str, str]]:
        queue = analysis_manager.subscribe(key)
        try:
            status = analysis_manager.get_status(key)
            yield {"event": "analysis", "data": status.model_dump_json()}
            if status.status in ("completed", "error"):
                return
            while True:
                try:
                    status = await asyncio.wait_for(queue.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    status = analysis_manager.get_status(key)
                    if status.status == "running":
                        continue
                    yield {"event": "analysis", "data": status.model_dump_json()}
                    return
                yield {"event": "analysis", "data": status.model_dump_json()}
                if status.status in ("completed", "error"):
                    return
        finally:
            analysis_manager.unsubscribe(key, queue)

    return EventSourceResponse(event_generator(), ping=15)


@router.get("/analysis/{username}/unanalyzed")
async def list_unanalyzed_games(
    username: str,
    limit: int = Query(10, ge=1, le=50),
    session: AsyncSession = Depends(get_db),
) -> list[dict]:
    """Return recent unanalyzed games (id, pgn, opponent, player_color) for browser WASM batch review."""
    player = await resolve_player(session, username)
    analyzed_subq = select(EngineAnalysis.game_id)
    games = list(
        (
            await session.scalars(
                select(Game)
                .where(Game.player_id == player.id, ~Game.id.in_(analyzed_subq))
                .order_by(Game.end_time.desc())
                .limit(limit)
            )
        ).all()
    )
    return [
        {
            "id": g.id,
            "pgn": g.pgn,
            "player_color": g.player_color,
            "opponent_username": g.opponent_username,
        }
        for g in games
    ]


@router.post("/analysis/{game_id}/save", response_model=EngineAnalysisOut)
async def save_client_analysis(
    game_id: int,
    payload: ClientAnalysisSaveIn,
    session: AsyncSession = Depends(get_db),
) -> EngineAnalysisOut:
    """Save move-by-move evaluations computed by client-side Stockfish WASM and extract blunder puzzles."""
    game = await session.get(Game, game_id)
    if game is None:
        raise HTTPException(status_code=404, detail=f"Game {game_id} not found")

    evals_by_ply = {
        pt.ply: PositionEval(cp=pt.cp, mate=pt.mate, best_move_uci=pt.best_move_uci)
        for pt in payload.evals
    }
    fields, puzzle_dicts = build_analysis_from_evals(
        game,
        evals_by_ply,
        depth=payload.depth,
        engine_version=payload.engine_version,
    )

    existing = await session.scalar(
        select(EngineAnalysis).where(EngineAnalysis.game_id == game_id)
    )
    if existing is None:
        existing = EngineAnalysis(game_id=game_id, **fields)
        session.add(existing)
    else:
        for k, v in fields.items():
            setattr(existing, k, v)

    now = datetime.now(timezone.utc)
    for pdict in puzzle_dicts:
        dup = await session.scalar(
            select(PersonalPuzzle).where(
                PersonalPuzzle.game_id == pdict["game_id"],
                PersonalPuzzle.ply == pdict["ply"],
            )
        )
        if dup is None:
            session.add(PersonalPuzzle(**pdict, next_review_at=now))

    await session.commit()
    await session.refresh(existing)

    raw_evals = json.loads(existing.evals_json) if existing.evals_json else []
    return EngineAnalysisOut(
        game_id=existing.game_id,
        depth=existing.depth,
        engine_version=existing.engine_version,
        evals=[MoveEvalOut(**item) for item in raw_evals],
        acpl=existing.acpl,
        accuracy=existing.accuracy,
        opening_acpl=existing.opening_acpl,
        middlegame_acpl=existing.middlegame_acpl,
        endgame_acpl=existing.endgame_acpl,
        blunders=existing.blunders,
        mistakes=existing.mistakes,
        inaccuracies=existing.inaccuracies,
    )


@router.get("/puzzles/{username}", response_model=list[PersonalPuzzleOut])
async def list_puzzles(
    username: str,
    due_only: bool = Query(False),
    limit: int = Query(30, ge=1, le=100),
    session: AsyncSession = Depends(get_db),
) -> list[PersonalPuzzleOut]:
    player = await resolve_player(session, username)
    stmt = (
        select(PersonalPuzzle, Game.opponent_username, Game.opening_name)
        .join(Game, PersonalPuzzle.game_id == Game.id)
        .where(PersonalPuzzle.player_id == player.id)
    )
    if due_only:
        stmt = stmt.where(PersonalPuzzle.next_review_at <= datetime.now(timezone.utc))
    stmt = stmt.order_by(
        PersonalPuzzle.next_review_at.asc(), PersonalPuzzle.win_prob_drop.desc()
    ).limit(limit)

    rows = (await session.execute(stmt)).all()
    return [
        PersonalPuzzleOut(
            **PersonalPuzzleOut.model_validate(puzzle).model_dump(
                exclude={"opponent_username", "opening_name"}
            ),
            opponent_username=opponent_username,
            opening_name=opening_name,
        )
        for puzzle, opponent_username, opening_name in rows
    ]


@router.post("/puzzles/{puzzle_id}/attempt", response_model=PersonalPuzzleOut)
async def record_puzzle_attempt(
    puzzle_id: int,
    payload: PuzzleAttemptIn,
    session: AsyncSession = Depends(get_db),
) -> PersonalPuzzleOut:
    puzzle = await session.get(PersonalPuzzle, puzzle_id)
    if puzzle is None:
        raise HTTPException(status_code=404, detail=f"Puzzle {puzzle_id} not found")

    puzzle.times_attempted += 1
    now = datetime.now(timezone.utc)
    if payload.solved:
        puzzle.times_solved += 1
        # Simple spaced repetition: 1d -> 3d -> 7d -> 14d
        days = min(14, 2 ** min(puzzle.times_solved - 1, 3))
        puzzle.next_review_at = now + timedelta(days=days)
    else:
        puzzle.next_review_at = now + timedelta(hours=4)

    await session.commit()
    await session.refresh(puzzle)

    game = await session.get(Game, puzzle.game_id)
    return PersonalPuzzleOut(
        **PersonalPuzzleOut.model_validate(puzzle).model_dump(
            exclude={"opponent_username", "opening_name"}
        ),
        opponent_username=game.opponent_username if game else None,
        opening_name=game.opening_name if game else None,
    )
