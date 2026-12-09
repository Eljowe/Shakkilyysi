"""End-to-end tests for the sync service and the read-only HTTP API.

Deterministic seed data for the API/analytics tests is documented in
``conftest.py``.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

import httpx
import respx
from sqlalchemy import func, select

from app.db.models import Game, GamePosition, Player, SyncArchive
from app.services.analytics import STARTING_FEN_KEY
from app.services.chesscom_client import ChessComClient, PlayerNotFoundError
from app.services.sync_service import sync_player

PROFILE = {
    "username": "testuser",
    "avatar": "https://images.chesscomfiles.com/avatar.png",
    "title": "NM",
}
STATS = {
    "chess_blitz": {"last": {"rating": 1600}},
    "chess_rapid": {"last": {"rating": 1550}},
}


class FakeChessComClient:
    """Offline stand-in for :class:`ChessComClient` used by the sync tests."""

    def __init__(
        self,
        archives: list[str],
        games_by_archive: dict[str, list[dict]],
        *,
        profile: dict | None = None,
        stats: dict | None = None,
        etags: dict[str, str] | None = None,
    ) -> None:
        self.archives = list(archives)
        self.games_by_archive = {
            url: list(games) for url, games in games_by_archive.items()
        }
        self.profile = dict(profile) if profile is not None else dict(PROFILE)
        self.stats = dict(stats) if stats is not None else dict(STATS)
        self.etags = dict(etags or {})
        self.profile_calls = 0
        self.stats_calls = 0
        self.archive_calls = 0
        self.month_calls: list[tuple[str, str | None]] = []

    async def fetch_player_profile(self, username: str) -> dict:
        self.profile_calls += 1
        return dict(self.profile)

    async def fetch_player_stats(self, username: str) -> dict:
        self.stats_calls += 1
        return json.loads(json.dumps(self.stats))

    async def fetch_archives(self, username: str) -> list[str]:
        self.archive_calls += 1
        return list(self.archives)

    async def fetch_month_games(
        self, archive_url: str, etag: str | None = None
    ) -> tuple[list[dict], str | None, bool]:
        self.month_calls.append((archive_url, etag))
        server_etag = self.etags.get(archive_url)
        if etag is not None and server_etag is not None and etag == server_etag:
            return [], etag, True
        games = list(self.games_by_archive.get(archive_url, []))
        return games, server_etag, False


def _month_parts(offset: int) -> tuple[int, int]:
    """Return ``(year, month)`` for the current month minus ``offset`` months."""
    now = datetime.now(timezone.utc)
    year, month_index = divmod(now.year * 12 + (now.month - 1) - offset, 12)
    return year, month_index + 1


def _archive_url(username: str, year: int, month: int) -> str:
    return f"https://api.chess.com/pub/player/{username}/games/{year:04d}/{month:02d}"


def _mid_month(year: int, month: int, day: int) -> datetime:
    return datetime(year, month, day, 12, 0, tzinfo=timezone.utc)


def _raw_game(
    *,
    url: str,
    end_time: datetime,
    username: str = "testuser",
    color: str = "white",
    player_result: str = "win",
    opponent_result: str = "resigned",
    player_rating: int = 1600,
    opponent_rating: int = 1500,
    opponent: str = "Opponent",
    time_class: str = "blitz",
    time_control: str = "180",
    rated: bool = True,
    accuracy: float = 85.0,
) -> dict:
    """Build a Chess.com archive game dict in the shape ``parse_game`` expects."""
    player_side = {
        "username": username,
        "rating": player_rating,
        "result": player_result,
    }
    opponent_side = {
        "username": opponent,
        "rating": opponent_rating,
        "result": opponent_result,
    }
    white, black = (
        (player_side, opponent_side)
        if color == "white"
        else (opponent_side, player_side)
    )
    return {
        "url": url,
        "pgn": "1. e4 {[%clk 0:02:58]} e5 {[%clk 0:02:58]} 1-0",
        "end_time": int(end_time.timestamp()),
        "time_class": time_class,
        "time_control": time_control,
        "rated": rated,
        "white": white,
        "black": black,
        "accuracies": {"white": accuracy, "black": accuracy - 5.0},
    }


# ---------------------------------------------------------------------------
# A. Health
# ---------------------------------------------------------------------------


async def test_health(client):
    response = await client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


# ---------------------------------------------------------------------------
# B. Sync service
# ---------------------------------------------------------------------------


async def test_sync_first_and_second_run(session_factory):
    months = {
        "prev2": _month_parts(2),
        "prev": _month_parts(1),
        "current": _month_parts(0),
    }
    urls = {
        key: _archive_url("testuser", year, month)
        for key, (year, month) in months.items()
    }
    prev2 = months["prev2"]
    prev = months["prev"]
    current = months["current"]

    game_urls = [f"https://www.chess.com/game/live/9{j:04d}" for j in range(5)]
    games_by_archive = {
        urls["prev2"]: [
            _raw_game(
                url=game_urls[0],
                end_time=_mid_month(prev2[0], prev2[1], 5),
                opponent="Prev2A",
            ),
            _raw_game(
                url=game_urls[1],
                end_time=_mid_month(prev2[0], prev2[1], 15),
                opponent="Prev2B",
            ),
        ],
        urls["prev"]: [
            _raw_game(
                url=game_urls[2],
                end_time=_mid_month(prev[0], prev[1], 6),
                opponent="PrevA",
            ),
            _raw_game(
                url=game_urls[3],
                end_time=_mid_month(prev[0], prev[1], 16),
                color="black",
                player_result="resigned",
                opponent_result="win",
                opponent="PrevB",
            ),
        ],
        urls["current"]: [
            _raw_game(
                url=game_urls[4],
                end_time=_mid_month(current[0], current[1], 1),
                opponent="Current",
            ),
        ],
    }
    etags = {
        urls["prev2"]: '"etag-prev2"',
        urls["prev"]: '"etag-prev"',
        urls["current"]: '"etag-current"',
    }
    fake = FakeChessComClient(
        list(urls.values()), games_by_archive, etags=etags
    )

    # --- First sync ------------------------------------------------------
    status = await sync_player(
        "TestUser", client=fake, session_factory=session_factory
    )

    assert status.status == "completed"
    assert status.total_months == 3
    assert status.synced_months == 3
    assert status.new_games == 5
    assert status.current_month is None
    assert status.error is None

    async with session_factory() as session:
        players = (await session.execute(select(Player))).scalars().all()
        assert len(players) == 1
        player = players[0]
        assert player.username == "testuser"
        assert player.avatar_url == PROFILE["avatar"]
        assert player.title == PROFILE["title"]
        assert json.loads(player.ratings_json) == STATS
        assert player.last_synced_at is not None

        archive_rows = (
            (await session.execute(select(SyncArchive))).scalars().all()
        )
        games = (await session.execute(select(Game))).scalars().all()
        positions = (
            (await session.execute(select(GamePosition))).scalars().all()
        )

    assert len(archive_rows) == 3
    by_month = {(row.year, row.month): row for row in archive_rows}
    for key, (year, month) in months.items():
        row = by_month[(year, month)]
        assert row.etag == etags[urls[key]]
        if key == "current":
            assert row.is_complete is False
            assert row.game_count == 1
        else:
            assert row.is_complete is True
            assert row.game_count == 2

    assert len(games) == 5
    assert {game.chesscom_url for game in games} == set(game_urls)
    assert len(positions) == 10
    assert all(position.game_id for position in positions)
    assert sorted(position.ply for position in positions) == [1] * 5 + [2] * 5

    # --- Second sync: complete months are skipped, current month revalidated
    calls_before = len(fake.month_calls)
    status_second = await sync_player(
        "TestUser", client=fake, session_factory=session_factory
    )

    new_calls = fake.month_calls[calls_before:]
    assert new_calls == [(urls["current"], etags[urls["current"]])]
    assert status_second.status == "completed"
    assert status_second.synced_months == 3
    assert status_second.new_games == 0
    assert status_second.current_month is None

    async with session_factory() as session:
        game_count = await session.scalar(
            select(func.count()).select_from(Game)
        )
        current_row = await session.scalar(
            select(SyncArchive).where(
                SyncArchive.year == current[0],
                SyncArchive.month == current[1],
            )
        )

    assert game_count == 5
    assert current_row is not None
    assert current_row.is_complete is False
    assert current_row.etag == etags[urls["current"]]
    assert current_row.game_count == 1


async def test_sync_deduplicates_games(session_factory):
    current = _month_parts(0)
    archive_url = _archive_url("dupuser", *current)
    duplicate_url = "https://www.chess.com/game/live/dup-1"
    duplicate = _raw_game(
        url=duplicate_url,
        end_time=_mid_month(current[0], current[1], 1),
        username="dupuser",
    )
    fake = FakeChessComClient(
        [archive_url],
        {archive_url: [duplicate, duplicate]},
        etags={archive_url: '"v1"'},
    )

    first = await sync_player(
        "dupuser", client=fake, session_factory=session_factory
    )
    assert first.status == "completed"
    assert first.total_months == 1
    assert first.synced_months == 1
    assert first.new_games == 1

    async with session_factory() as session:
        count = await session.scalar(
            select(func.count())
            .select_from(Game)
            .where(Game.chesscom_url == duplicate_url)
        )
    assert count == 1

    # The month changed upstream (new etag) and the same game is returned.
    fake.etags[archive_url] = '"v2"'
    second = await sync_player(
        "dupuser", client=fake, session_factory=session_factory
    )
    assert fake.month_calls[-1] == (archive_url, '"v1"')
    assert second.status == "completed"
    assert second.synced_months == 1
    assert second.new_games == 0

    async with session_factory() as session:
        count = await session.scalar(
            select(func.count())
            .select_from(Game)
            .where(Game.chesscom_url == duplicate_url)
        )
        row = await session.scalar(select(SyncArchive))
    assert count == 1
    assert row.etag == '"v2"'


async def test_fetch_month_games_sends_etag_and_handles_304_and_200():
    url = "https://api.chess.com/pub/player/testuser/games/2024/01"

    with respx.mock(assert_all_called=True) as router:
        route = router.get(url).mock(return_value=httpx.Response(304))
        client = ChessComClient()
        try:
            games, etag, not_modified = await client.fetch_month_games(
                url, etag='"abc"'
            )
        finally:
            await client.aclose()
        assert games == []
        assert etag == '"abc"'
        assert not_modified is True
        request = route.calls.last.request
        assert request.headers.get("If-None-Match") == '"abc"'

    payload = {"games": [{"url": "https://www.chess.com/game/live/1"}]}
    with respx.mock(assert_all_called=True) as router:
        route = router.get(url).mock(
            return_value=httpx.Response(
                200, json=payload, headers={"etag": '"def"'}
            )
        )
        client = ChessComClient()
        try:
            games, etag, not_modified = await client.fetch_month_games(url)
        finally:
            await client.aclose()
        assert games == payload["games"]
        assert etag == '"def"'
        assert not_modified is False
        assert "If-None-Match" not in route.calls.last.request.headers


class _MissingPlayerClient(FakeChessComClient):
    async def fetch_player_profile(self, username: str) -> dict:
        raise PlayerNotFoundError(f"Chess.com resource not found: {username}")


async def test_sync_player_not_found_reports_error(session_factory):
    fake = _MissingPlayerClient([], {})
    status = await sync_player(
        "ghost", client=fake, session_factory=session_factory
    )

    assert status.status == "error"
    assert status.error
    assert "ghost" in status.error

    async with session_factory() as session:
        player_count = await session.scalar(
            select(func.count()).select_from(Player)
        )
    assert player_count == 0


# ---------------------------------------------------------------------------
# C. Seeded read-only API
# ---------------------------------------------------------------------------


def _ids(seeded: dict) -> list[int]:
    return [game["id"] for game in seeded["games"]]


async def _list_games(client, **params):
    response = await client.get("/api/players/seeduser/games", params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def test_get_player(client, seeded):
    response = await client.get("/api/players/seeduser")
    assert response.status_code == 200
    data = response.json()
    assert data["username"] == "seeduser"
    assert isinstance(data["id"], int)
    assert data["avatar_url"] == "https://images.chesscomfiles.com/seed-avatar.png"
    assert data["title"] == "IM"
    assert data["ratings"] == {"blitz": {"rating": 1560}, "rapid": {"rating": 1555}}
    assert data["total_games"] == 6
    assert data["last_synced_at"] is not None

    upper = await client.get("/api/players/SeedUser")
    assert upper.status_code == 200
    assert upper.json()["username"] == "seeduser"
    assert upper.json()["total_games"] == 6


async def test_get_player_404(client):
    response = await client.get("/api/players/nobody")
    assert response.status_code == 404


async def test_list_games_ordering_and_pagination(client, seeded):
    ids = _ids(seeded)

    first_page = await _list_games(client)
    assert first_page["total"] == 6
    assert first_page["page"] == 1
    assert first_page["page_size"] == 25
    assert first_page["pages"] == 1
    assert [item["id"] for item in first_page["items"]] == list(reversed(ids))

    page_one = await _list_games(client, page=1, page_size=2)
    page_two = await _list_games(client, page=2, page_size=2)
    assert page_one["total"] == 6
    assert page_one["pages"] == 3
    assert page_two["page"] == 2
    assert page_two["page_size"] == 2
    assert [item["id"] for item in page_one["items"]] == [ids[5], ids[4]]
    assert [item["id"] for item in page_two["items"]] == [ids[3], ids[2]]
    page_one_ids = {item["id"] for item in page_one["items"]}
    page_two_ids = {item["id"] for item in page_two["items"]}
    assert page_one_ids.isdisjoint(page_two_ids)


async def test_list_games_filters(client, seeded):
    ids = _ids(seeded)
    g1, g2, g3, g4, g5, g6 = ids

    def result_ids(payload) -> set[int]:
        return {item["id"] for item in payload["items"]}

    # color
    assert result_ids(await _list_games(client, color="white")) == {g1, g3, g5}
    assert result_ids(await _list_games(client, color="black")) == {g2, g4, g6}

    # time_class
    assert result_ids(await _list_games(client, time_class="blitz")) == {
        g1,
        g2,
        g5,
    }
    assert result_ids(await _list_games(client, time_class="rapid")) == {
        g3,
        g4,
        g6,
    }

    # rated
    assert result_ids(await _list_games(client, rated="true")) == {
        g1,
        g2,
        g3,
        g4,
        g6,
    }
    assert result_ids(await _list_games(client, rated="false")) == {g5}

    # result
    assert result_ids(await _list_games(client, result="win")) == {g1}
    assert result_ids(await _list_games(client, result="draw")) == {g6}
    assert result_ids(await _list_games(client, result="loss")) == {
        g2,
        g3,
        g4,
        g5,
    }

    # eco: stored uppercase, query lowercase must still match
    assert result_ids(await _list_games(client, eco="b00")) == {g1, g3}
    assert result_ids(await _list_games(client, eco="C50")) == {g5, g6}

    # search: opponent substring and opening-name substring, case-insensitive
    assert result_ids(await _list_games(client, search="ALICE")) == {g1}
    assert result_ids(await _list_games(client, search="italian")) == {g5, g6}

    # date bounds (inclusive)
    assert result_ids(
        await _list_games(client, date_from="2023-11-04T00:00:00")
    ) == {g4, g5, g6}
    assert result_ids(
        await _list_games(client, date_to="2023-11-02T23:59:59")
    ) == {g1, g2}


async def test_list_games_validation(client, seeded):
    for params in ({"page": 0}, {"page_size": 0}, {"page_size": 201}):
        response = await client.get(
            "/api/players/seeduser/games", params=params
        )
        assert response.status_code == 422, params

    response = await client.get(
        "/api/players/seeduser/games", params={"date_from": "not-a-date"}
    )
    assert response.status_code == 422


async def test_list_games_unknown_player_and_empty_result(client, seeded):
    response = await client.get("/api/players/ghost/games")
    assert response.status_code == 404

    empty = await _list_games(client, search="zzzz-nothing-matches")
    assert empty["total"] == 0
    assert empty["pages"] == 0
    assert empty["items"] == []


async def test_get_game_detail(client, seeded):
    game = seeded["games"][0]
    response = await client.get(f"/api/games/{game['id']}")
    assert response.status_code == 200
    data = response.json()

    assert data["id"] == game["id"]
    assert data["chesscom_url"] == game["url"]
    assert data["end_time"].startswith("2023-11-01T10:00:00")
    assert data["time_class"] == "blitz"
    assert data["result"] == "win"
    assert isinstance(data["pgn"], str)
    assert data["pgn"] == game["pgn"]

    positions = data["positions"]
    assert [position["ply"] for position in positions] == [1, 2]
    first, second = positions
    assert first["fen_key"] == STARTING_FEN_KEY
    assert first["move_uci"] == "e2e4"
    assert first["move_san"] == "e4"
    assert first["clock_remaining_sec"] == 178.0
    assert first["time_spent_sec"] == 2.0
    assert second["move_uci"] == "e7e5"
    assert second["move_san"] == "e5"


async def test_get_game_404(client):
    response = await client.get("/api/games/999999")
    assert response.status_code == 404


async def test_overview(client, seeded):
    response = await client.get("/api/analytics/seeduser/overview")
    assert response.status_code == 200
    data = response.json()

    assert data["total_games"] == 6
    assert (data["wins"], data["draws"], data["losses"]) == (1, 1, 4)
    assert data["win_rate"] == 16.67
    assert data["draw_rate"] == 16.67
    assert data["loss_rate"] == 66.67

    assert data["color_split"]["white"] == {
        "games": 3,
        "wins": 1,
        "draws": 0,
        "losses": 2,
        "win_rate": 33.33,
        "draw_rate": 0.0,
        "loss_rate": 66.67,
    }
    assert data["color_split"]["black"] == {
        "games": 3,
        "wins": 0,
        "draws": 1,
        "losses": 2,
        "win_rate": 0.0,
        "draw_rate": 33.33,
        "loss_rate": 66.67,
    }

    assert data["termination_breakdown"]["won_by"] == {"checkmate": 1}
    assert data["termination_breakdown"]["lost_by"] == {
        "resignation": 1,
        "timeout": 2,
        "checkmate": 1,
    }

    time_classes = data["time_class_breakdown"]
    assert time_classes["blitz"]["games"] == 3
    assert time_classes["blitz"]["wins"] == 1
    assert time_classes["blitz"]["losses"] == 2
    assert time_classes["blitz"]["win_rate"] == 33.33
    assert time_classes["rapid"]["games"] == 3
    assert time_classes["rapid"]["draws"] == 1
    assert time_classes["rapid"]["losses"] == 2
    assert time_classes["rapid"]["draw_rate"] == 33.33

    history = data["rating_history"]
    assert len(history) == 6
    assert [point["result"] for point in history] == [
        "win",
        "loss",
        "loss",
        "loss",
        "loss",
        "draw",
    ]
    assert [point["rating"] for point in history] == [
        1600,
        1595,
        1580,
        1570,
        1560,
        1555,
    ]
    times = [datetime.fromisoformat(point["end_time"]) for point in history]
    assert times == sorted(times)
    assert all(point["result"] in {"win", "draw", "loss"} for point in history)

    tilt = data["tilt_stats"]
    assert set(tilt) == {"0", "1", "2", "3+"}
    assert tilt["0"] == {
        "games": 2,
        "wins": 1,
        "draws": 0,
        "losses": 1,
        "win_rate": 50.0,
    }
    assert tilt["1"]["games"] == 1
    assert tilt["1"]["losses"] == 1
    assert tilt["2"]["games"] == 1
    assert tilt["2"]["losses"] == 1
    assert tilt["3+"]["games"] == 2
    assert tilt["3+"]["wins"] == 0
    assert tilt["3+"]["draws"] == 1
    assert tilt["3+"]["losses"] == 1
    assert tilt["3+"]["win_rate"] == 0.0


async def test_overview_color_filter(client, seeded):
    response = await client.get(
        "/api/analytics/seeduser/overview", params={"color": "white"}
    )
    assert response.status_code == 200
    data = response.json()
    assert data["total_games"] == 3
    assert (data["wins"], data["draws"], data["losses"]) == (1, 0, 2)
    assert data["color_split"]["white"]["games"] == 3
    assert data["color_split"]["black"]["games"] == 0
    assert sum(bucket["games"] for bucket in data["tilt_stats"].values()) == 3


async def test_overview_unknown_player(client):
    response = await client.get("/api/analytics/ghost/overview")
    assert response.status_code == 404


async def test_openings(client, seeded):
    response = await client.get("/api/analytics/seeduser/openings")
    assert response.status_code == 200
    data = response.json()
    assert len(data) == 5

    games_counts = [item["games"] for item in data]
    assert games_counts == sorted(games_counts, reverse=True)

    top = data[0]
    assert top["player_color"] == "white"
    assert top["eco"] == "B00"
    assert top["opening_name"] == "King's Pawn Game"
    assert top["games"] == 2
    assert (top["wins"], top["draws"], top["losses"]) == (1, 0, 1)
    assert top["win_rate"] == 50.0
    assert top["avg_opponent_rating"] == 1450.0
    assert top["avg_ply"] == 4.0

    lookup = {(item["player_color"], item["eco"]): item for item in data}
    assert lookup[("black", "C50")]["draws"] == 1
    assert lookup[("black", "C50")]["avg_opponent_rating"] == 1500.0
    assert lookup[("black", "C20")]["losses"] == 1
    assert lookup[("black", "D00")]["losses"] == 1
    assert lookup[("white", "C50")]["losses"] == 1

    limited = await client.get(
        "/api/analytics/seeduser/openings", params={"limit": 1}
    )
    assert limited.status_code == 200
    assert len(limited.json()) == 1
    assert limited.json()[0]["eco"] == "B00"

    black_only = await client.get(
        "/api/analytics/seeduser/openings", params={"color": "black"}
    )
    assert black_only.status_code == 200
    black_groups = black_only.json()
    assert len(black_groups) == 3
    assert all(item["player_color"] == "black" for item in black_groups)
    assert {item["eco"] for item in black_groups} == {"C20", "C50", "D00"}

    missing = await client.get("/api/analytics/ghost/openings")
    assert missing.status_code == 404


async def test_opening_tree(client, seeded):
    response = await client.get("/api/analytics/seeduser/opening-tree")
    assert response.status_code == 200
    data = response.json()
    assert data["fen_key"] == STARTING_FEN_KEY
    assert data["total_games"] == 6

    moves = data["moves"]
    assert [move["move_san"] for move in moves] == ["e4", "d4"]
    e4, d4 = moves
    assert e4["move_uci"] == "e2e4"
    assert e4["games"] == 4
    assert (e4["wins"], e4["draws"], e4["losses"]) == (1, 0, 3)
    assert e4["win_rate"] == 25.0
    assert e4["avg_opponent_rating"] == 1457.5
    assert d4["move_uci"] == "d2d4"
    assert d4["games"] == 2
    assert (d4["wins"], d4["draws"], d4["losses"]) == (0, 1, 1)
    assert d4["avg_opponent_rating"] == 1510.0

    after_e4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -"
    reply = await client.get(
        "/api/analytics/seeduser/opening-tree",
        params={"fen_key": after_e4},
    )
    assert reply.status_code == 200
    reply_data = reply.json()
    assert reply_data["fen_key"] == after_e4
    assert reply_data["total_games"] == 4
    reply_moves = reply_data["moves"]
    assert [move["move_san"] for move in reply_moves] == ["c5", "e5"]
    assert reply_moves[0]["move_uci"] == "c7c5"
    assert reply_moves[0]["games"] == 2
    assert reply_moves[0]["losses"] == 2
    assert reply_moves[1]["move_uci"] == "e7e5"
    assert reply_moves[1]["games"] == 2
    assert reply_moves[1]["wins"] == 1
    assert reply_moves[1]["losses"] == 1
    assert reply_moves[1]["win_rate"] == 50.0
    assert reply_moves[1]["avg_opponent_rating"] == 1490.0

    missing = await client.get("/api/analytics/ghost/opening-tree")
    assert missing.status_code == 404
