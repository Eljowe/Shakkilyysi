from __future__ import annotations

import asyncio
from typing import Any

import httpx

from app.config import settings


class ChessComError(Exception):
    """Base error for Chess.com API failures."""


class PlayerNotFoundError(ChessComError):
    """Raised when the requested player does not exist (HTTP 404)."""


class ChessComClient:
    BASE_URL = "https://api.chess.com"

    def __init__(
        self,
        user_agent: str | None = None,
        *,
        timeout: float = 20.0,
        max_retries: int = 3,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._user_agent = user_agent or settings.chesscom_user_agent
        self._timeout = timeout
        self._max_retries = max_retries
        self._client = client
        self._owns_client = client is None

    async def aclose(self) -> None:
        if self._owns_client and self._client is not None:
            await self._client.aclose()
            self._client = None

    async def __aenter__(self) -> "ChessComClient":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        await self.aclose()

    def _get_client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(
                headers={"User-Agent": self._user_agent},
                timeout=self._timeout,
                follow_redirects=True,
            )
        return self._client

    async def _get_json(
        self, url: str, headers: dict[str, str] | None = None
    ) -> tuple[Any, httpx.Response]:
        client = self._get_client()
        attempt = 0
        while True:
            try:
                response = await client.get(url, headers=headers)
            except httpx.TransportError as exc:
                if attempt >= self._max_retries:
                    raise ChessComError(
                        f"Request to {url} failed after {attempt + 1} attempts: {exc}"
                    ) from exc
                await asyncio.sleep(min(0.5 * 2**attempt, 5.0))
                attempt += 1
                continue

            status = response.status_code
            if status == 304:
                return None, response
            if status == 429 or 500 <= status < 600:
                if attempt >= self._max_retries:
                    raise ChessComError(
                        f"Request to {url} failed with HTTP {status} after "
                        f"{attempt + 1} attempts"
                    )
                delay = self._retry_after_seconds(response)
                if delay is None:
                    delay = min(0.5 * 2**attempt, 5.0)
                await asyncio.sleep(delay)
                attempt += 1
                continue
            if status == 404:
                raise PlayerNotFoundError(f"Chess.com resource not found: {url}")
            if status >= 400:
                raise ChessComError(f"Chess.com request to {url} returned HTTP {status}")

            try:
                return response.json(), response
            except ValueError as exc:
                raise ChessComError(f"Invalid JSON from {url}") from exc

    @staticmethod
    def _retry_after_seconds(response: httpx.Response) -> float | None:
        raw = response.headers.get("Retry-After")
        if not raw:
            return None
        try:
            return max(0.0, float(raw))
        except ValueError:
            return None

    async def fetch_player_profile(self, username: str) -> dict:
        data, _ = await self._get_json(
            f"{self.BASE_URL}/pub/player/{username.lower()}"
        )
        return data or {}

    async def fetch_player_stats(self, username: str) -> dict:
        data, _ = await self._get_json(
            f"{self.BASE_URL}/pub/player/{username.lower()}/stats"
        )
        return data or {}

    async def fetch_archives(self, username: str) -> list[str]:
        data, _ = await self._get_json(
            f"{self.BASE_URL}/pub/player/{username.lower()}/games/archives"
        )
        if not isinstance(data, dict):
            return []
        return list(data.get("archives", []) or [])

    async def fetch_month_games(
        self, archive_url: str, etag: str | None = None
    ) -> tuple[list[dict], str | None, bool]:
        headers = {"If-None-Match": etag} if etag else None
        data, response = await self._get_json(archive_url, headers=headers)
        if response.status_code == 304:
            return [], etag, True
        games = data.get("games") if isinstance(data, dict) else None
        return list(games or []), response.headers.get("etag"), False
