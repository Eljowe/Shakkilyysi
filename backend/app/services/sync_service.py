"""Chess.com game synchronisation into the local database."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Game, GamePosition, Player, SyncArchive
from app.db.session import AsyncSessionLocal
from app.schemas import SyncStatusOut
from app.services.chesscom_client import ChessComClient, ChessComError
from app.services.pgn_parser import parse_game

_ARCHIVE_RE = re.compile(r"/games/(\d{4})/(\d{2})/?$")
_DEDUPE_CHUNK_SIZE = 400

_GAME_FIELDS = (
    "chesscom_url",
    "end_time",
    "time_class",
    "time_control",
    "rated",
    "player_color",
    "result",
    "termination",
    "player_rating",
    "opponent_username",
    "opponent_rating",
    "eco",
    "opening_name",
    "ply_count",
    "pgn",
    "chesscom_accuracy",
)


def _key(username: str) -> str:
    """Normalise a username for use as a dictionary key."""
    return username.strip().lower()


class SyncManager:
    """Tracks in-flight syncs and fans status updates out to subscribers."""

    def __init__(self) -> None:
        self._statuses: dict[str, SyncStatusOut] = {}
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._subscribers: dict[str, set[asyncio.Queue[SyncStatusOut]]] = {}

    def get_status(self, username: str) -> SyncStatusOut:
        key = _key(username)
        status = self._statuses.get(key)
        if status is None:
            return SyncStatusOut(username=key)
        return status.model_copy(deep=True)

    def is_running(self, username: str) -> bool:
        task = self._tasks.get(_key(username))
        return task is not None and not task.done()

    async def start_sync(
        self, username: str, client: ChessComClient | None = None
    ) -> SyncStatusOut:
        key = _key(username)
        if self.is_running(key):
            return self.get_status(key)
        status = SyncStatusOut(username=key, status="running")
        self._statuses[key] = status
        self._tasks[key] = asyncio.create_task(self._run(key, client))
        return self.get_status(key)

    async def wait(
        self, username: str, timeout: float | None = 30.0
    ) -> SyncStatusOut:
        key = _key(username)
        task = self._tasks.get(key)
        if task is not None:
            try:
                await asyncio.wait_for(asyncio.shield(task), timeout)
            except (asyncio.TimeoutError, TimeoutError):
                pass
        return self.get_status(key)

    def subscribe(self, username: str) -> asyncio.Queue[SyncStatusOut]:
        key = _key(username)
        queue: asyncio.Queue[SyncStatusOut] = asyncio.Queue()
        self._subscribers.setdefault(key, set()).add(queue)
        return queue

    def unsubscribe(
        self, username: str, queue: asyncio.Queue[SyncStatusOut]
    ) -> None:
        key = _key(username)
        queues = self._subscribers.get(key)
        if queues is None:
            return
        queues.discard(queue)
        if not queues:
            self._subscribers.pop(key, None)

    def reset(self) -> None:
        for task in self._tasks.values():
            task.cancel()
        self._tasks.clear()
        self._statuses.clear()
        self._subscribers.clear()

    async def _run(
        self, username: str, client: ChessComClient | None = None
    ) -> None:
        key = _key(username)
        try:
            try:
                status = await sync_player(username, client=client)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # defensive: sync_player should not raise
                status = self.get_status(key)
                status.status = "error"
                status.error = str(exc)
                status.current_month = None
            self._record(status)
        finally:
            self._tasks.pop(key, None)

    def _record(self, status: SyncStatusOut) -> None:
        """Store a defensive copy of ``status`` and publish it."""
        snapshot = status.model_copy(deep=True)
        self._statuses[snapshot.username] = snapshot
        self._publish(snapshot)

    def _publish(self, status: SyncStatusOut) -> None:
        for queue in list(self._subscribers.get(status.username, ())):
            try:
                queue.put_nowait(status.model_copy(deep=True))
            except asyncio.QueueFull:
                pass


sync_manager = SyncManager()


async def sync_player(
    username: str,
    *,
    client: ChessComClient | None = None,
    session_factory: (
        Callable[[], AbstractAsyncContextManager[AsyncSession]] | None
    ) = None,
) -> SyncStatusOut:
    """Fetch a player's Chess.com data into the database.

    Network/parse failures are reported through the returned status object
    rather than raised (except for cancellation).
    """
    owned_client = client is None
    if client is None:
        client = ChessComClient()
    factory = session_factory or AsyncSessionLocal

    key = _key(username)
    now = datetime.now(timezone.utc)
    status = SyncStatusOut(username=key, status="running")
    sync_manager._record(status)

    try:
        profile = await client.fetch_player_profile(key)
        stats: dict = {}
        try:
            stats = await client.fetch_player_stats(key)
        except ChessComError:
            pass

        async with factory() as session:
            player = await session.scalar(
                select(Player).where(Player.username == key)
            )
            if player is None:
                player = Player(username=key)
                session.add(player)
            player.avatar_url = profile.get("avatar") or None
            player.title = profile.get("title") or None
            player.ratings_json = json.dumps(stats)
            player.last_synced_at = now
            await session.flush()
            player_id = player.id
            await session.commit()

        archives = await client.fetch_archives(key)
        status.total_months = len(archives)
        sync_manager._record(status)

        for archive_url in archives:
            match = _ARCHIVE_RE.search(archive_url or "")
            if not match:
                continue
            year = int(match.group(1))
            month = int(match.group(2))
            status.current_month = f"{year:04d}-{month:02d}"
            is_past = (year, month) < (now.year, now.month)

            async with factory() as session:
                row = await session.scalar(
                    select(SyncArchive).where(
                        SyncArchive.player_id == player_id,
                        SyncArchive.year == year,
                        SyncArchive.month == month,
                    )
                )

                if row is not None and row.is_complete and is_past:
                    status.synced_months += 1
                    sync_manager._record(status)
                    continue

                row_etag = row.etag if row is not None else None
                games, new_etag, not_modified = await client.fetch_month_games(
                    archive_url, etag=row_etag
                )

                if not not_modified:
                    parsed_games = []
                    seen: set[str] = set()
                    for raw in games:
                        if not isinstance(raw, dict):
                            continue
                        parsed = parse_game(
                            raw, pgn=raw.get("pgn"), username=key
                        )
                        if parsed is None or not parsed.chesscom_url:
                            continue
                        if parsed.chesscom_url in seen:
                            continue
                        seen.add(parsed.chesscom_url)
                        parsed_games.append(parsed)

                    urls = [parsed.chesscom_url for parsed in parsed_games]
                    existing: set[str] = set()
                    for start in range(0, len(urls), _DEDUPE_CHUNK_SIZE):
                        chunk = urls[start : start + _DEDUPE_CHUNK_SIZE]
                        existing.update(
                            (
                                await session.scalars(
                                    select(Game.chesscom_url).where(
                                        Game.player_id == player_id,
                                        Game.chesscom_url.in_(chunk),
                                    )
                                )
                            ).all()
                        )

                    for parsed in parsed_games:
                        if parsed.chesscom_url in existing:
                            continue
                        game = Game(
                            player_id=player_id,
                            **{
                                field: getattr(parsed, field)
                                for field in _GAME_FIELDS
                            },
                        )
                        session.add(game)
                        await session.flush()
                        for position in parsed.positions:
                            session.add(
                                GamePosition(
                                    game_id=game.id,
                                    ply=position.ply,
                                    fen_key=position.fen_key,
                                    move_uci=position.move_uci,
                                    move_san=position.move_san,
                                    clock_remaining_sec=(
                                        position.clock_remaining_sec
                                    ),
                                    time_spent_sec=position.time_spent_sec,
                                )
                            )
                        existing.add(parsed.chesscom_url)
                        status.new_games += 1

                month_start = datetime(year, month, 1, tzinfo=timezone.utc)
                if month == 12:
                    next_month = datetime(year + 1, 1, 1, tzinfo=timezone.utc)
                else:
                    next_month = datetime(
                        year, month + 1, 1, tzinfo=timezone.utc
                    )
                month_count = await session.scalar(
                    select(func.count())
                    .select_from(Game)
                    .where(
                        Game.player_id == player_id,
                        Game.end_time >= month_start,
                        Game.end_time < next_month,
                    )
                )

                if row is None:
                    row = SyncArchive(
                        player_id=player_id, year=year, month=month
                    )
                    session.add(row)
                row.etag = new_etag or row_etag
                row.game_count = month_count or 0
                row.is_complete = is_past
                row.synced_at = datetime.now(timezone.utc)
                await session.commit()

            status.synced_months += 1
            sync_manager._record(status)

        status.status = "completed"
        status.current_month = None

        async with factory() as session:
            player = await session.get(Player, player_id)
            if player is not None:
                player.last_synced_at = datetime.now(timezone.utc)
                await session.commit()

        sync_manager._record(status)
        return status
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        status.status = "error"
        status.error = str(exc)
        status.current_month = None
        sync_manager._record(status)
        return status
    finally:
        if owned_client:
            await client.aclose()
