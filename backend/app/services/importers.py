"""Manual PGN and Lichess.org game importers."""

from __future__ import annotations

import hashlib
import io
import json
from datetime import datetime, timezone

import chess.pgn
import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Game, GamePosition, Player
from app.services.pgn_parser import _extract_positions, normalize_result, normalize_termination


async def _ensure_player(session: AsyncSession, username: str) -> Player:
    key = username.strip().lower()
    player = await session.scalar(select(Player).where(Player.username == key))
    if player is None:
        player = Player(username=key, last_synced_at=datetime.now(timezone.utc))
        session.add(player)
        await session.flush()
    return player


async def import_pgn_text(
    session: AsyncSession,
    username: str,
    pgn_text: str,
    player_name_override: str | None = None,
) -> dict[str, int]:
    """Import one or more PGN games into the player's local archive."""
    player = await _ensure_player(session, username)
    target_name = (player_name_override or username).strip().lower()

    stream = io.StringIO(pgn_text)
    imported = 0
    skipped = 0

    while True:
        pgn_game = chess.pgn.read_game(stream)
        if pgn_game is None:
            break
        exported = str(pgn_game)
        digest = hashlib.sha256(exported.encode("utf-8")).hexdigest()[:24]
        site_url = pgn_game.headers.get("Link") or pgn_game.headers.get("Site") or ""
        unique_url = (
            site_url
            if site_url.startswith("http")
            else f"pgn://local/{player.username}/{digest}"
        )

        dup = await session.scalar(
            select(Game.id).where(
                Game.player_id == player.id, Game.chesscom_url == unique_url
            )
        )
        if dup is not None:
            skipped += 1
            continue

        white_hdr = (pgn_game.headers.get("White") or "White").strip()
        black_hdr = (pgn_game.headers.get("Black") or "Black").strip()
        if black_hdr.lower() == target_name and white_hdr.lower() != target_name:
            player_color = "black"
            opponent_username = white_hdr
        else:
            player_color = "white"
            opponent_username = black_hdr

        res_hdr = (pgn_game.headers.get("Result") or "*").strip()
        if res_hdr == "1-0":
            result = "win" if player_color == "white" else "loss"
        elif res_hdr == "0-1":
            result = "win" if player_color == "black" else "loss"
        elif res_hdr == "1/2-1/2":
            result = "draw"
        else:
            result = "draw"

        time_control = pgn_game.headers.get("TimeControl") or "600"
        positions, ply_count = _extract_positions(pgn_game, time_control)

        date_hdr = (pgn_game.headers.get("UTCDate") or pgn_game.headers.get("Date") or "").replace("?", "01")
        try:
            end_time = datetime.strptime(date_hdr, "%Y.%m.%d").replace(tzinfo=timezone.utc)
        except ValueError:
            end_time = datetime.now(timezone.utc)

        def _elo(key: str) -> int:
            try:
                return int(pgn_game.headers.get(key) or 0)
            except ValueError:
                return 0

        player_rating = _elo("WhiteElo" if player_color == "white" else "BlackElo")
        opp_rating = _elo("BlackElo" if player_color == "white" else "WhiteElo")

        game = Game(
            player_id=player.id,
            chesscom_url=unique_url,
            end_time=end_time,
            time_class="pgn",
            time_control=time_control,
            rated=True,
            player_color=player_color,
            result=result,
            termination="other",
            player_rating=player_rating,
            opponent_username=opponent_username,
            opponent_rating=opp_rating,
            eco=(pgn_game.headers.get("ECO") or None),
            opening_name=(pgn_game.headers.get("Opening") or None),
            ply_count=ply_count,
            pgn=exported,
            chesscom_accuracy=None,
        )
        session.add(game)
        await session.flush()
        for pos in positions:
            session.add(
                GamePosition(
                    game_id=game.id,
                    ply=pos.ply,
                    fen_key=pos.fen_key,
                    move_uci=pos.move_uci,
                    move_san=pos.move_san,
                    clock_remaining_sec=pos.clock_remaining_sec,
                    time_spent_sec=pos.time_spent_sec,
                )
            )
        imported += 1

    await session.commit()
    return {"imported": imported, "skipped": skipped}


async def sync_lichess_games(
    session: AsyncSession,
    username: str,
    lichess_username: str,
    max_games: int = 100,
) -> dict[str, int]:
    """Fetch recent standard games from Lichess public NDJSON API into the player's archive."""
    player = await _ensure_player(session, username)
    li_user = lichess_username.strip().lower()
    url = f"https://lichess.org/api/games/user/{li_user}"
    params = {
        "max": str(max(1, min(300, max_games))),
        "pgnInJson": "true",
        "clocks": "true",
        "opening": "true",
        "perfType": "bullet,blitz,rapid,classical",
    }

    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.get(
            url,
            params=params,
            headers={"Accept": "application/x-ndjson"},
        )
        if resp.status_code != 200:
            raise ValueError(f"Lichess API returned HTTP {resp.status_code}")
        raw_lines = [line for line in resp.text.splitlines() if line.strip()]

    imported = 0
    skipped = 0
    for line in raw_lines:
        try:
            item = json.loads(line)
        except ValueError:
            continue
        if item.get("variant", "standard") != "standard":
            continue
        gid = item.get("id")
        if not gid:
            continue
        game_url = f"https://lichess.org/{gid}"
        dup = await session.scalar(
            select(Game.id).where(
                Game.player_id == player.id, Game.chesscom_url == game_url
            )
        )
        if dup is not None:
            skipped += 1
            continue

        players_obj = item.get("players") or {}
        w_info = players_obj.get("white") or {}
        b_info = players_obj.get("black") or {}
        w_name = str((w_info.get("user") or {}).get("name") or "White")
        b_name = str((b_info.get("user") or {}).get("name") or "Black")

        if b_name.lower() == li_user:
            player_color = "black"
            opp_name = w_name
            p_rating = int(b_info.get("rating") or 0)
            o_rating = int(w_info.get("rating") or 0)
        else:
            player_color = "white"
            opp_name = b_name
            p_rating = int(w_info.get("rating") or 0)
            o_rating = int(b_info.get("rating") or 0)

        winner = item.get("winner")
        if winner is None:
            result = "draw"
        elif winner == player_color:
            result = "win"
        else:
            result = "loss"

        status_str = str(item.get("status") or "other")
        term_map = {
            "mate": "checkmate",
            "resign": "resignation",
            "outoftime": "timeout",
            "draw": "draw_agreement",
            "stalemate": "stalemate",
        }
        termination = term_map.get(status_str, normalize_termination(status_str))

        clock_obj = item.get("clock") or {}
        tc_str = (
            f"{clock_obj.get('initial', 600)}+{clock_obj.get('increment', 0)}"
            if clock_obj
            else "600"
        )
        pgn_text = str(item.get("pgn") or "")
        pgn_game = chess.pgn.read_game(io.StringIO(pgn_text)) if pgn_text else None
        positions, ply_count = _extract_positions(pgn_game, tc_str)

        ts_ms = item.get("lastMoveAt") or item.get("createdAt")
        end_time = (
            datetime.fromtimestamp(int(ts_ms) / 1000.0, tz=timezone.utc)
            if ts_ms
            else datetime.now(timezone.utc)
        )
        opening = item.get("opening") or {}

        game = Game(
            player_id=player.id,
            chesscom_url=game_url,
            end_time=end_time,
            time_class=str(item.get("speed") or "rapid"),
            time_control=tc_str,
            rated=bool(item.get("rated", True)),
            player_color=player_color,
            result=normalize_result("win" if result == "win" else "agreed" if result == "draw" else "resigned"),
            termination=termination,
            player_rating=p_rating,
            opponent_username=opp_name,
            opponent_rating=o_rating,
            eco=opening.get("eco"),
            opening_name=opening.get("name"),
            ply_count=ply_count,
            pgn=pgn_text,
            chesscom_accuracy=None,
        )
        session.add(game)
        await session.flush()
        for pos in positions:
            session.add(
                GamePosition(
                    game_id=game.id,
                    ply=pos.ply,
                    fen_key=pos.fen_key,
                    move_uci=pos.move_uci,
                    move_san=pos.move_san,
                    clock_remaining_sec=pos.clock_remaining_sec,
                    time_spent_sec=pos.time_spent_sec,
                )
            )
        imported += 1

    await session.commit()
    return {"imported": imported, "skipped": skipped}
