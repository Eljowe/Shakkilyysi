"""Player profile and Chess.com sync endpoints."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from app.db.models import Game, Player
from app.db.session import get_db
from app.schemas import PlayerOut, SyncStatusOut
from app.services.importers import import_pgn_text, sync_lichess_games
from app.services.sync_service import sync_manager

router = APIRouter(prefix="/players", tags=["players"])


async def resolve_player(session: AsyncSession, username: str) -> Player:
    """Return the stored player or raise a 404 HTTPException."""
    key = username.strip().lower()
    player = (
        await session.execute(
            select(Player).where(func.lower(Player.username) == key)
        )
    ).scalar_one_or_none()
    if player is None:
        raise HTTPException(
            status_code=404, detail=f"Player '{username}' not found"
        )
    return player


@router.get("/{username}", response_model=PlayerOut)
async def get_player(
    username: str, session: AsyncSession = Depends(get_db)
) -> PlayerOut:
    player = await resolve_player(session, username)
    total_games = (
        await session.execute(
            select(func.count())
            .select_from(Game)
            .where(Game.player_id == player.id)
        )
    ).scalar_one()

    ratings = None
    if player.ratings_json:
        try:
            ratings = json.loads(player.ratings_json)
        except (TypeError, ValueError):
            ratings = None

    return PlayerOut(
        id=player.id,
        username=player.username,
        avatar_url=player.avatar_url,
        title=player.title,
        ratings=ratings,
        last_synced_at=player.last_synced_at,
        total_games=total_games,
    )


@router.post("/{username}/sync", response_model=SyncStatusOut)
async def start_sync(username: str) -> SyncStatusOut:
    return await sync_manager.start_sync(username)


@router.get("/{username}/sync/status", response_model=SyncStatusOut)
async def get_sync_status(username: str) -> SyncStatusOut:
    return sync_manager.get_status(username)


@router.get("/{username}/sync/stream")
async def sync_stream(username: str) -> EventSourceResponse:
    key = username.strip().lower()

    async def event_generator() -> AsyncIterator[dict[str, str]]:
        queue = sync_manager.subscribe(key)
        try:
            status = sync_manager.get_status(key)
            yield {"event": "sync", "data": status.model_dump_json()}
            if status.status in ("completed", "error"):
                return

            while True:
                try:
                    status = await asyncio.wait_for(
                        queue.get(), timeout=30.0
                    )
                except TimeoutError:
                    status = sync_manager.get_status(key)
                    if status.status == "running":
                        continue
                    yield {"event": "sync", "data": status.model_dump_json()}
                    return
                yield {"event": "sync", "data": status.model_dump_json()}
                if status.status in ("completed", "error"):
                    return
                if status.status == "idle" and not sync_manager.is_running(
                    key
                ):
                    return
        finally:
            sync_manager.unsubscribe(key, queue)

    return EventSourceResponse(event_generator(), ping=15)


class PgnImportIn(BaseModel):
    pgn: str
    player_name_override: str | None = None


class LichessSyncIn(BaseModel):
    lichess_username: str
    max_games: int = 100


@router.post("/{username}/import-pgn")
async def import_pgn_endpoint(
    username: str,
    body: PgnImportIn,
    session: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    if not body.pgn.strip():
        raise HTTPException(status_code=400, detail="PGN content is empty")
    return await import_pgn_text(
        session, username, body.pgn, body.player_name_override
    )


@router.post("/{username}/sync-lichess")
async def sync_lichess_endpoint(
    username: str,
    body: LichessSyncIn,
    session: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    if not _USERNAME_RE.match(body.lichess_username):
        raise HTTPException(status_code=400, detail="Invalid Lichess username")
    try:
        return await sync_lichess_games(
            session, username, body.lichess_username, body.max_games
        )
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
