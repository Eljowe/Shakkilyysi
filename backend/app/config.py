from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite+aiosqlite:///./chess_analyzer.db"
    chesscom_user_agent: str = (
        "ChessAnalyzerApp/1.0 (contact: local-dev@chess-analyzer.app)"
    )
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost",
        "https://localhost",
        "capacitor://localhost",
        "tauri://localhost",
        "http://tauri.localhost",
    ]
    stockfish_path: str | None = None


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
