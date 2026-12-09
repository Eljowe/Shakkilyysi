from __future__ import annotations

from datetime import datetime, timezone

import chess
import chess.pgn
import pytest

from app.services.analytics import STARTING_FEN_KEY
from app.services.pgn_parser import (
    MAX_POSITIONS,
    opening_name_from_eco_url,
    normalize_result,
    normalize_termination,
    parse_game,
)

AFTER_E4_FEN = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -"

SAMPLE_PGN = """[Event "Live Chess"]
[Site "Chess.com"]
[Date "2025.02.10"]
[White "alice"]
[Black "bob"]
[Result "1-0"]
[ECO "B20"]
[ECOUrl "https://www.chess.com/openings/Sicilian-Defense-2.Nf3-d6-3.d4"]
[TimeControl "600"]

1. e4 {[%clk 0:09:58.5]} 1... c5 {[%clk 0:09:57.0]} 2. Nf3 {[%clk 0:09:53.5]} 2... d6 {[%clk 0:09:50.0]} 3. d4 {[%clk 0:09:48.5]} 3... cxd4 {[%clk 0:09:44.0]} 1-0
"""

SHORT_PGN = "1. e4 e5 1-0\n"

PGN_WITH_UTC = """[UTCDate "2024.01.02"]
[UTCTime "03:04:05"]

1. e4 1-0
"""


def _base_raw(**overrides) -> dict:
    """A complete, valid Chess.com archive game with sensible defaults."""
    raw = {
        "url": "https://www.chess.com/game/live/555",
        "end_time": 1739188800,
        "time_class": "blitz",
        "time_control": "180",
        "rated": True,
        "white": {"username": "alice", "rating": 1500, "result": "win"},
        "black": {"username": "bob", "rating": 1400, "result": "resigned"},
        "pgn": SHORT_PGN,
    }
    raw.update(overrides)
    return raw


def _build_long_pgn(plies: int = 40) -> str:
    """Build a legal game (knight shuffles) longer than MAX_POSITIONS plies."""
    game = chess.pgn.Game()
    node = game
    board = chess.Board()
    cycle = [chess.Move.from_uci(uci) for uci in ("g1f3", "g8f6", "f3g1", "f6g8")]
    for index in range(plies):
        move = cycle[index % len(cycle)]
        if move not in board.legal_moves:
            raise AssertionError(f"illegal shuffle move {move} at ply {index + 1}")
        node = node.add_variation(move)
        board.push(move)
    return str(game)


LONG_PGN = _build_long_pgn(40)


# ---------------------------------------------------------------------------
# normalize_result / normalize_termination
# ---------------------------------------------------------------------------


def test_normalize_result_and_termination() -> None:
    assert normalize_result("win") == "win"
    assert normalize_result("agreed") == "draw"
    assert normalize_result("timevsinsufficient") == "draw"
    assert normalize_result("checkmated") == "loss"
    assert normalize_result("timeout") == "loss"

    assert normalize_termination("checkmated") == "checkmate"
    assert normalize_termination("resigned") == "resignation"
    assert normalize_termination("timeout") == "timeout"
    assert normalize_termination("agreed") == "draw_agreement"
    assert normalize_termination("unknown_code") == "other"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("win", "win"),
        ("Win", "win"),
        ("  Win ", "win"),
        ("agreed", "draw"),
        ("repetition", "draw"),
        ("stalemate", "draw"),
        ("insufficient", "draw"),
        ("50move", "draw"),
        ("timevsinsufficient", "draw"),
        ("checkmated", "loss"),
        ("timeout", "loss"),
        ("TIMEOUT", "loss"),
        ("resigned", "loss"),
        ("abandoned", "loss"),
        ("", "loss"),
        ("   ", "loss"),
        ("garbage", "loss"),
        (None, "loss"),
    ],
)
def test_normalize_result_table(raw, expected) -> None:
    assert normalize_result(raw) == expected, f"normalize_result({raw!r})"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("checkmated", "checkmate"),
        ("resigned", "resignation"),
        ("timeout", "timeout"),
        ("  Timeout  ", "timeout"),
        ("abandoned", "abandoned"),
        ("agreed", "draw_agreement"),
        ("repetition", "repetition"),
        ("stalemate", "stalemate"),
        ("insufficient", "insufficient"),
        ("timevsinsufficient", "insufficient"),
        (None, "other"),
        ("nonsense", "other"),
    ],
)
def test_normalize_termination_table(raw, expected) -> None:
    assert normalize_termination(raw) == expected, f"normalize_termination({raw!r})"


# ---------------------------------------------------------------------------
# opening_name_from_eco_url
# ---------------------------------------------------------------------------


def test_opening_name_from_eco_url() -> None:
    url = "https://www.chess.com/openings/Sicilian-Defense-2.Nf3-d6-3.d4"
    assert opening_name_from_eco_url(url) == "Sicilian Defense: 2.Nf3 d6 3.d4"
    assert opening_name_from_eco_url("https://www.chess.com/openings/London-System") == "London System"
    assert opening_name_from_eco_url("") is None


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        (
            "https://www.chess.com/openings/Sicilian-Defense-2.Nf3-d6-3.d4",
            "Sicilian Defense: 2.Nf3 d6 3.d4",
        ),
        ("https://www.chess.com/openings/Ruy-Lopez", "Ruy Lopez"),
        ("https://www.chess.com/openings/Ruy-Lopez/", "Ruy Lopez"),
        ("https://www.chess.com/openings/Ruy-Lopez?x=1", "Ruy Lopez"),
        ("https://www.chess.com/openings/Ruy-Lopez#frag", "Ruy Lopez"),
        (
            "https://www.chess.com/openings/London-System%20Main-Line",
            "London System Main: Line",
        ),
        ("https://www.chess.com/openings/", None),
        ("https://example.com/foo", None),
        ("", None),
        (None, None),
    ],
)
def test_opening_name_from_eco_url_table(url, expected) -> None:
    assert opening_name_from_eco_url(url) == expected, f"for url {url!r}"


# ---------------------------------------------------------------------------
# parse_game: happy path
# ---------------------------------------------------------------------------


def test_parse_game_extracts_metadata_and_clocks() -> None:
    raw = {
        "url": "https://www.chess.com/game/live/123456",
        "end_time": 1739188800,
        "time_class": "rapid",
        "time_control": "600",
        "rated": True,
        "eco": "https://www.chess.com/openings/Sicilian-Defense-2.Nf3-d6-3.d4",
        "accuracies": {"white": 88.4, "black": 74.2},
        "white": {"username": "Alice", "rating": 1520, "result": "win"},
        "black": {"username": "Bob", "rating": 1495, "result": "resigned"},
        "pgn": SAMPLE_PGN,
    }

    parsed = parse_game(raw, username="alice", pgn=SAMPLE_PGN)
    assert parsed is not None
    assert parsed.chesscom_url == "https://www.chess.com/game/live/123456"
    assert parsed.end_time == datetime.fromtimestamp(1739188800, tz=timezone.utc)
    assert parsed.time_class == "rapid"
    assert parsed.time_control == "600"
    assert parsed.rated is True
    assert parsed.player_color == "white"
    assert parsed.result == "win"
    assert parsed.termination == "resignation"
    assert parsed.player_rating == 1520
    assert parsed.opponent_username == "Bob"
    assert parsed.opponent_rating == 1495
    assert parsed.eco == "B20"
    assert parsed.opening_name == "Sicilian Defense: 2.Nf3 d6 3.d4"
    assert parsed.chesscom_accuracy == 88.4
    assert parsed.ply_count == 6
    assert parsed.pgn == SAMPLE_PGN

    # Positions are plies 1..N in order.
    assert [position.ply for position in parsed.positions] == [1, 2, 3, 4, 5, 6]
    assert len(parsed.positions) == parsed.ply_count

    first = parsed.positions[0]
    assert first.ply == 1
    assert first.fen_key == "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"
    assert first.fen_key == STARTING_FEN_KEY
    assert first.move_uci == "e2e4"
    assert first.move_san == "e4"
    assert first.clock_remaining_sec == 598.5
    assert first.time_spent_sec == 1.5

    assert (parsed.positions[1].move_uci, parsed.positions[1].move_san) == ("c7c5", "c5")
    assert [
        (position.move_uci, position.move_san) for position in parsed.positions
    ] == [
        ("e2e4", "e4"),
        ("c7c5", "c5"),
        ("g1f3", "Nf3"),
        ("d7d6", "d6"),
        ("d2d4", "d4"),
        ("c5d4", "cxd4"),
    ]

    third = parsed.positions[2]
    assert third.ply == 3
    assert third.move_san == "Nf3"
    assert third.clock_remaining_sec == 593.5
    assert third.time_spent_sec == 5.0

    # Every one of the first three plies carries numeric clock/time data.
    for position in parsed.positions[:3]:
        assert isinstance(position.clock_remaining_sec, (int, float))
        assert isinstance(position.time_spent_sec, (int, float))


# ---------------------------------------------------------------------------
# parse_game: FEN key normalization
# ---------------------------------------------------------------------------


def _sample_parsed():
    raw = _base_raw(pgn=SAMPLE_PGN, time_control="600")
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    return parsed


def test_fen_keys_have_four_fields() -> None:
    parsed = _sample_parsed()
    for position in parsed.positions:
        fields = position.fen_key.split(" ")
        assert len(fields) == 4, (
            f"ply {position.ply} fen_key should drop halfmove/fullmove counters: "
            f"{position.fen_key!r}"
        )


def test_fen_key_after_e4() -> None:
    parsed = _sample_parsed()
    # The key stored on ply 2 is the position *before* black's reply, i.e. after 1.e4.
    assert parsed.positions[1].fen_key == AFTER_E4_FEN


def test_successive_fen_keys_differ() -> None:
    parsed = _sample_parsed()
    keys = [position.fen_key for position in parsed.positions]
    for earlier, later in zip(keys, keys[1:]):
        assert earlier != later, f"duplicate fen_key across plies: {earlier!r}"


# ---------------------------------------------------------------------------
# parse_game: perspective handling
# ---------------------------------------------------------------------------


def test_parse_game_as_opponent_swaps_sides() -> None:
    raw = _base_raw(accuracies={"white": 80.0, "black": 70.0}, time_control="300")
    parsed = parse_game(raw, username="bob")
    assert parsed is not None
    assert parsed.player_color == "black"
    assert parsed.result == "loss"
    assert parsed.termination == "resignation"
    assert parsed.player_rating == 1400
    assert parsed.opponent_username == "alice"
    assert parsed.opponent_rating == 1500
    assert parsed.chesscom_accuracy == 70.0


@pytest.mark.parametrize("username", ["Alice", "ALICE", "  Alice  "])
def test_username_matching_is_case_insensitive(username) -> None:
    parsed = parse_game(_base_raw(), username=username)
    assert parsed is not None
    assert parsed.player_color == "white"


def test_username_absent_from_game_returns_none() -> None:
    assert parse_game(_base_raw(), username="nobody") is None


@pytest.mark.parametrize(
    ("player_color", "expected"),
    [
        ("black", "black"),
        ("BLACK", "black"),
        ("garbage", "white"),
        (123, "white"),
        (None, "white"),
    ],
)
def test_username_none_uses_raw_player_color(player_color, expected) -> None:
    raw = _base_raw()
    if player_color is None:
        raw.pop("player_color", None)
    else:
        raw["player_color"] = player_color
    parsed = parse_game(raw, username=None)
    assert parsed is not None
    assert parsed.player_color == expected


# ---------------------------------------------------------------------------
# parse_game: termination derivation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("white_result", "black_result", "expected_result", "expected_termination"),
    [
        ("win", "resigned", "win", "resignation"),
        ("win", "timeout", "win", "timeout"),
        ("win", "checkmated", "win", "checkmate"),
        ("agreed", "agreed", "draw", "draw_agreement"),
        ("resigned", "win", "loss", "resignation"),
        ("timeout", "win", "loss", "timeout"),
    ],
)
def test_termination_derived_from_results(
    white_result, black_result, expected_result, expected_termination
) -> None:
    raw = _base_raw(
        white={"username": "alice", "rating": 1500, "result": white_result},
        black={"username": "bob", "rating": 1400, "result": black_result},
    )
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.result == expected_result
    assert parsed.termination == expected_termination


# ---------------------------------------------------------------------------
# parse_game: ECO / opening source priority
# ---------------------------------------------------------------------------


def test_pgn_headers_win_over_eco_url_slug() -> None:
    pgn = '[ECO "C50"]\n[Opening "Italian Game"]\n\n1. e4 e5 1-0\n'
    raw = _base_raw(eco="https://www.chess.com/openings/Sicilian-Defense-B20", pgn=pgn)
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.eco == "C50"
    assert parsed.opening_name == "Italian Game"


def test_opening_name_from_slug_when_headers_absent() -> None:
    raw = _base_raw(eco="https://www.chess.com/openings/Sicilian-Defense")
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.opening_name == "Sicilian Defense"
    assert parsed.eco is None


def test_eco_code_from_slug_when_headers_absent() -> None:
    raw = _base_raw(eco="https://www.chess.com/openings/B20-Sicilian-Defense")
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.eco == "B20"


def test_no_eco_and_no_url_yields_none() -> None:
    parsed = parse_game(_base_raw(), username="alice")
    assert parsed is not None
    assert parsed.eco is None
    assert parsed.opening_name is None


@pytest.mark.parametrize("key", ["eco", "ECOUrl"])
def test_either_raw_url_key_is_accepted(key) -> None:
    raw = _base_raw(**{key: "https://www.chess.com/openings/B20-Sicilian-Defense"})
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.eco == "B20"
    assert parsed.opening_name is not None


# ---------------------------------------------------------------------------
# parse_game: clock parsing
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("clock", "expected"),
    [
        ("0:09:58.5", 598.5),
        ("9:58.5", 598.5),
        ("0:00:09.9", 9.9),
        ("1:00:00", 3600.0),
    ],
)
def test_clock_formats_parse_to_seconds(clock, expected) -> None:
    pgn = f"1. e4 {{[%clk {clock}]}} 1-0\n"
    parsed = parse_game(_base_raw(pgn=pgn, time_control="600"), username="alice")
    assert parsed is not None
    assert parsed.positions[0].clock_remaining_sec == expected


def test_move_without_comment_has_no_clock() -> None:
    parsed = parse_game(_base_raw(pgn="1. e4 1-0\n", time_control="600"), username="alice")
    assert parsed is not None
    assert parsed.positions[0].clock_remaining_sec is None
    assert parsed.positions[0].time_spent_sec is None


def test_empty_time_control_computes_spent_from_second_move_on() -> None:
    pgn = (
        "1. e4 {[%clk 0:09:50]} 1... e5 {[%clk 0:09:50]} "
        "2. Nf3 {[%clk 0:09:57]} 2... Nc6 {[%clk 0:09:57]} 1-0\n"
    )
    parsed = parse_game(_base_raw(pgn=pgn, time_control=""), username="alice")
    assert parsed is not None
    # No base time: the first move of each colour cannot be measured.
    assert parsed.positions[0].time_spent_sec is None
    assert parsed.positions[1].time_spent_sec is None
    # Later moves use the previous clock reading.
    assert parsed.positions[2].time_spent_sec == 0.0
    assert parsed.positions[3].time_spent_sec == 0.0


def test_time_spent_never_negative_when_clock_increases() -> None:
    pgn = (
        "1. e4 {[%clk 0:09:50]} 1... e5 {[%clk 0:09:50]} "
        "2. Nf3 {[%clk 0:09:57]} 2... Nc6 {[%clk 0:09:57]} 1-0\n"
    )
    parsed = parse_game(_base_raw(pgn=pgn, time_control="600"), username="alice")
    assert parsed is not None
    assert parsed.positions[2].time_spent_sec == 0.0
    assert parsed.positions[3].time_spent_sec == 0.0
    for position in parsed.positions:
        if position.time_spent_sec is not None:
            assert position.time_spent_sec >= 0.0


# ---------------------------------------------------------------------------
# parse_game: position cap
# ---------------------------------------------------------------------------


def test_positions_capped_at_max_positions() -> None:
    assert MAX_POSITIONS == 30
    parsed = parse_game(_base_raw(pgn=LONG_PGN), username="alice")
    assert parsed is not None
    assert parsed.ply_count > MAX_POSITIONS
    assert parsed.ply_count == 40
    assert len(parsed.positions) == MAX_POSITIONS == 30
    assert [position.ply for position in parsed.positions] == list(range(1, 31))


# ---------------------------------------------------------------------------
# parse_game: resilience
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("pgn", ["", "   ", "\n\t \n"])
def test_blank_pgn_yields_no_positions(pgn) -> None:
    parsed = parse_game(_base_raw(pgn=pgn), username="alice")
    assert parsed is not None
    assert parsed.ply_count == 0
    assert parsed.positions == []


def test_parse_game_handles_malformed_pgn_gracefully() -> None:
    raw = {
        "url": "https://www.chess.com/game/live/999",
        "end_time": 1739188800,
        "time_class": "blitz",
        "time_control": "180",
        "rated": True,
        "white": {"username": "alice", "rating": 1400, "result": "timeout"},
        "black": {"username": "carol", "rating": 1410, "result": "win"},
        "pgn": "not valid pgn %%%%",
    }
    parsed = parse_game(raw, username="alice", pgn=raw["pgn"])
    assert parsed is not None
    assert parsed.result == "loss"
    assert parsed.termination == "timeout"
    assert parsed.positions == []


def test_parse_game_none_returns_none() -> None:
    assert parse_game(None) is None


def test_parse_game_empty_dict_with_username_returns_none() -> None:
    assert parse_game({}, username="nobody") is None


def test_parse_game_empty_dict_without_username_returns_defaults() -> None:
    parsed = parse_game({}, username=None)
    assert parsed is not None
    assert parsed.player_color == "white"
    assert parsed.result == "loss"
    assert parsed.termination == "other"
    assert parsed.ply_count == 0
    assert parsed.positions == []
    assert parsed.chesscom_url == ""
    assert parsed.eco is None
    assert parsed.opening_name is None
    assert parsed.rated is False


@pytest.mark.parametrize(
    "side",
    [
        {"white": "oops"},
        {"black": 123},
    ],
)
def test_non_dict_sides_return_none(side) -> None:
    raw = _base_raw(**side)
    assert parse_game(raw, username="alice") is None


def test_missing_url_becomes_empty_string() -> None:
    raw = _base_raw()
    raw.pop("url")
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.chesscom_url == ""


def test_invalid_end_time_falls_back_to_utc_headers() -> None:
    raw = _base_raw(end_time="abc", pgn=PGN_WITH_UTC)
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.end_time == datetime(2024, 1, 2, 3, 4, 5, tzinfo=timezone.utc)
    assert parsed.end_time.tzinfo is timezone.utc


def test_invalid_end_time_without_headers_falls_back_to_now() -> None:
    raw = _base_raw(end_time="abc", pgn=SHORT_PGN)
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert isinstance(parsed.end_time, datetime)
    assert parsed.end_time.tzinfo is timezone.utc
    assert parsed.end_time.utcoffset().total_seconds() == 0


@pytest.mark.parametrize("accuracies", ["missing", None, "not-a-dict", 42])
def test_missing_or_invalid_accuracies_yield_none(accuracies) -> None:
    raw = _base_raw()
    if accuracies == "missing":
        raw.pop("accuracies", None)
    else:
        raw["accuracies"] = accuracies
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.chesscom_accuracy is None


def test_non_numeric_accuracy_yields_none() -> None:
    parsed = parse_game(_base_raw(accuracies={"white": "n/a"}), username="alice")
    assert parsed is not None
    assert parsed.chesscom_accuracy is None


def test_missing_rated_defaults_to_false() -> None:
    raw = _base_raw()
    raw.pop("rated")
    parsed = parse_game(raw, username="alice")
    assert parsed is not None
    assert parsed.rated is False
