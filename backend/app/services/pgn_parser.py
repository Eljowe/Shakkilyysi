from __future__ import annotations

import io
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import unquote

import chess
import chess.pgn

_DRAW_RESULTS = frozenset(
    {"agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"}
)
_LOSS_RESULTS = frozenset({"checkmated", "timeout", "resigned", "abandoned", "lose"})

_TERMINATION_MAP = {
    "checkmated": "checkmate",
    "resigned": "resignation",
    "timeout": "timeout",
    "abandoned": "abandoned",
    "agreed": "draw_agreement",
    "repetition": "repetition",
    "stalemate": "stalemate",
    "insufficient": "insufficient",
    "timevsinsufficient": "insufficient",
}

_ECO_CODE_RE = re.compile(r"^[A-E]\d{2}$")
_CLK_RE = re.compile(r"\[%clk\s+([0-9]+(?::[0-9]+){0,2}(?:\.[0-9]+)?)\]")
_DIGITS_RE = re.compile(r"(\d+)")

MAX_POSITIONS = 30


@dataclass(slots=True)
class ParsedPosition:
    ply: int
    fen_key: str
    move_uci: str
    move_san: str
    clock_remaining_sec: float | None
    time_spent_sec: float | None


@dataclass(slots=True)
class ParsedGame:
    chesscom_url: str
    end_time: datetime
    time_class: str
    time_control: str
    rated: bool
    player_color: str
    result: str
    termination: str
    player_rating: int
    opponent_username: str
    opponent_rating: int
    eco: str | None
    opening_name: str | None
    ply_count: int
    pgn: str
    chesscom_accuracy: float | None
    positions: list[ParsedPosition]


def normalize_result(raw: str) -> str:
    """Map a Chess.com per-side result to "win", "draw" or "loss"."""
    value = (raw or "").strip().lower()
    if value == "win":
        return "win"
    if value in _DRAW_RESULTS:
        return "draw"
    if value in _LOSS_RESULTS:
        return "loss"
    return "loss"


def normalize_termination(raw: str) -> str:
    """Map a Chess.com termination value to a compact internal label."""
    return _TERMINATION_MAP.get((raw or "").strip().lower(), "other")


def opening_name_from_eco_url(url: str) -> str | None:
    """Derive a human-readable opening name from a Chess.com ECO URL."""
    if not url:
        return None
    marker = "/openings/"
    lowered = url.lower()
    index = lowered.find(marker)
    if index < 0:
        return None
    slug = url[index + len(marker) :]
    slug = slug.split("?")[0].split("#")[0].rstrip("/")
    slug = unquote(slug)
    tokens = [token for token in slug.split("-") if token]
    if not tokens:
        return None
    family_tokens = [tokens[0]]
    if len(tokens) > 1 and not tokens[1][:1].isdigit():
        family_tokens.append(tokens[1])
    family = " ".join(family_tokens)
    variation = " ".join(tokens[len(family_tokens) :])
    return f"{family}: {variation}" if variation else family


def parse_game(
    raw: dict,
    username: str | None = None,
    pgn: str | None = None,
) -> ParsedGame | None:
    """Parse one Chess.com archive game. Never raises: failures return None."""
    try:
        rules = str(raw.get("rules") or "chess").strip().lower()
        if rules and rules != "chess":
            return None

        white = raw.get("white") or {}
        black = raw.get("black") or {}
        if not isinstance(white, dict) or not isinstance(black, dict):
            return None

        if username:
            target = username.strip().lower()
            white_name = str(white.get("username") or "").lower()
            black_name = str(black.get("username") or "").lower()
            if target == white_name:
                player_color = "white"
            elif target == black_name:
                player_color = "black"
            else:
                return None
        else:
            candidate = str(raw.get("player_color") or "white").lower()
            player_color = candidate if candidate in ("white", "black") else "white"

        player_side = white if player_color == "white" else black
        opponent_side = black if player_color == "white" else white

        pgn_text = pgn if pgn is not None else (raw.get("pgn") or "")
        if not isinstance(pgn_text, str):
            pgn_text = str(pgn_text)
        game = _read_pgn(pgn_text)

        end_time = _resolve_end_time(raw, game)

        result = normalize_result(str(player_side.get("result") or ""))
        decisive = "other"
        for side in (white, black):
            value = str(side.get("result") or "").strip().lower()
            if value and value != "win":
                decisive = value
                break
        termination = normalize_termination(decisive)

        time_class = str(raw.get("time_class") or "")
        time_control = str(raw.get("time_control") or "")

        accuracy_raw = None
        accuracies = raw.get("accuracies")
        if isinstance(accuracies, dict):
            accuracy_raw = accuracies.get(player_color)
        chesscom_accuracy = _as_float(accuracy_raw)

        eco_url = _eco_url(raw, game)

        eco = None
        if game is not None:
            header_eco = (game.headers.get("ECO") or "").strip()
            eco = header_eco or None
        if not eco:
            eco = _eco_code_from_url(eco_url)

        opening_name = None
        if game is not None:
            header_opening = (game.headers.get("Opening") or "").strip()
            opening_name = header_opening or None
        if not opening_name:
            opening_name = opening_name_from_eco_url(eco_url or "")

        positions, ply_count = _extract_positions(game, time_control)

        return ParsedGame(
            chesscom_url=str(raw.get("url") or ""),
            end_time=end_time,
            time_class=time_class,
            time_control=time_control,
            rated=bool(raw.get("rated", False)),
            player_color=player_color,
            result=result,
            termination=termination,
            player_rating=_as_int(player_side.get("rating")),
            opponent_username=str(opponent_side.get("username") or ""),
            opponent_rating=_as_int(opponent_side.get("rating")),
            eco=eco,
            opening_name=opening_name,
            ply_count=ply_count,
            pgn=pgn_text,
            chesscom_accuracy=chesscom_accuracy,
            positions=positions,
        )
    except Exception:
        return None


def _read_pgn(pgn_text: str) -> chess.pgn.Game | None:
    if not pgn_text or not pgn_text.strip():
        return None
    try:
        return chess.pgn.read_game(io.StringIO(pgn_text))
    except Exception:
        return None


def _resolve_end_time(raw: dict, game: chess.pgn.Game | None) -> datetime:
    try:
        stamp = raw.get("end_time")
        if stamp is not None:
            return datetime.fromtimestamp(int(stamp), tz=timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        pass
    if game is not None:
        try:
            date_part = game.headers.get("UTCDate") or ""
            time_part = game.headers.get("UTCTime") or ""
            if date_part and time_part:
                parsed = datetime.strptime(
                    f"{date_part} {time_part}", "%Y.%m.%d %H:%M:%S"
                )
                return parsed.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            pass
    return datetime.now(timezone.utc)


def _as_int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def _as_float(value: Any) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _eco_url(raw: dict, game: chess.pgn.Game | None) -> str | None:
    raw_url = raw.get("eco") or raw.get("ECOUrl")
    if raw_url:
        return str(raw_url)
    if game is not None:
        header_url = game.headers.get("ECOUrl")
        if header_url:
            return header_url
    return None


def _eco_code_from_url(url: str | None) -> str | None:
    if not url:
        return None
    marker = "/openings/"
    index = url.lower().find(marker)
    if index >= 0:
        slug = url[index + len(marker) :]
    else:
        slug = url
    slug = slug.split("?")[0].split("#")[0].rstrip("/")
    for token in re.split(r"[-_/\s]+", unquote(slug)):
        if _ECO_CODE_RE.match(token):
            return token
    return None


def _parse_time_control(time_control: str) -> tuple[float | None, float]:
    """Return (base_seconds, increment_seconds) from Chess.com time_control like '180+2'."""
    tc = (time_control or "").strip()
    if not tc or "/" in tc:
        # Daily chess like '1/259200' has no live clock increment
        return None, 0.0
    parts = tc.split("+", 1)
    base: float | None = None
    inc = 0.0
    m0 = _DIGITS_RE.search(parts[0])
    if m0:
        try:
            base = float(m0.group(1))
        except ValueError:
            base = None
    if len(parts) == 2:
        m1 = _DIGITS_RE.search(parts[1])
        if m1:
            try:
                inc = float(m1.group(1))
            except ValueError:
                inc = 0.0
    return base, inc


def extract_pgn_clocks(
    pgn_text: str, time_control: str
) -> list[tuple[int, str, float, float | None]]:
    """Extract (ply, color, clock_remaining_sec, time_spent_sec) across the ENTIRE game."""
    if not pgn_text or "[%clk" not in pgn_text:
        return []
    base_seconds, increment = _parse_time_control(time_control)
    matches = _CLK_RE.findall(pgn_text)
    if not matches:
        return []
    results: list[tuple[int, str, float, float | None]] = []
    last_clock: dict[str, float] = {}
    for idx, raw_clk in enumerate(matches, start=1):
        clk = _parse_clock_seconds(f"[%clk {raw_clk}]")
        if clk is None:
            continue
        color = "white" if idx % 2 == 1 else "black"
        prev = last_clock.get(color)
        time_spent: float | None = None
        if prev is None:
            if base_seconds is not None:
                time_spent = round(max(0.0, base_seconds - clk), 2)
        else:
            time_spent = round(max(0.0, prev + increment - clk), 2)
        last_clock[color] = clk
        results.append((idx, color, clk, time_spent))
    return results


def _extract_positions(
    game: chess.pgn.Game | None, time_control: str
) -> tuple[list[ParsedPosition], int]:
    positions: list[ParsedPosition] = []
    ply_count = 0
    if game is None:
        return positions, 0
    try:
        base_seconds, increment = _parse_time_control(time_control)
        last_clock: dict[str, float] = {}
        for node in game.mainline():
            move = node.move
            if move is None:
                break
            ply_count += 1
            parent = node.parent
            board = parent.board() if parent is not None else chess.Board()
            fen_key = " ".join(board.fen().split(" ")[:4])
            try:
                move_san = board.san(move)
            except Exception:
                move_san = move.uci()
            clock = _parse_clock_seconds(node.comment)
            color = "white" if ply_count % 2 == 1 else "black"

            time_spent: float | None = None
            if clock is not None:
                previous = last_clock.get(color)
                if previous is None:
                    if base_seconds is not None:
                        time_spent = round(max(0.0, base_seconds - clock), 2)
                else:
                    time_spent = round(max(0.0, previous + increment - clock), 2)
                last_clock[color] = clock

            if ply_count <= MAX_POSITIONS:
                positions.append(
                    ParsedPosition(
                        ply=ply_count,
                        fen_key=fen_key,
                        move_uci=move.uci(),
                        move_san=move_san,
                        clock_remaining_sec=clock,
                        time_spent_sec=time_spent,
                    )
                )
    except Exception:
        return positions, ply_count
    return positions, ply_count


def _base_seconds(time_control: str) -> float | None:
    match = _DIGITS_RE.search(time_control or "")
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def _parse_clock_seconds(comment: str | None) -> float | None:
    match = _CLK_RE.search(comment or "")
    if not match:
        return None
    parts = match.group(1).split(":")
    try:
        values = [float(part) for part in parts]
    except ValueError:
        return None
    if len(values) == 3:
        return values[0] * 3600 + values[1] * 60 + values[2]
    if len(values) == 2:
        return values[0] * 60 + values[1]
    if len(values) == 1:
        return values[0]
    return None
