from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict


class PlayerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    avatar_url: str | None = None
    title: str | None = None
    ratings: dict | None = None
    last_synced_at: datetime | None = None
    total_games: int = 0


class SyncStatusOut(BaseModel):
    username: str
    status: Literal["idle", "running", "completed", "error"] = "idle"
    total_months: int = 0
    synced_months: int = 0
    new_games: int = 0
    current_month: str | None = None
    error: str | None = None


class GameSummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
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
    eco: str | None = None
    opening_name: str | None = None
    ply_count: int
    chesscom_accuracy: float | None = None
    opening_win_rate: float | None = None


class MoveOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    ply: int
    fen_key: str
    move_uci: str
    move_san: str
    clock_remaining_sec: float | None = None
    time_spent_sec: float | None = None


class MoveEvalOut(BaseModel):
    ply: int
    cp: int | None = None
    mate: int | None = None
    best_move_uci: str | None = None
    win_prob: float | None = None
    classification: Literal["best", "good", "inaccuracy", "mistake", "blunder"] | None = None


class EngineAnalysisOut(BaseModel):
    game_id: int
    depth: int
    engine_version: str
    evals: list[MoveEvalOut] = []
    acpl: float
    accuracy: float | None = None
    opening_acpl: float | None = None
    middlegame_acpl: float | None = None
    endgame_acpl: float | None = None
    blunders: int
    mistakes: int
    inaccuracies: int


class ClientEvalPointIn(BaseModel):
    ply: int
    cp: int | None = None
    mate: int | None = None
    best_move_uci: str | None = None


class ClientAnalysisSaveIn(BaseModel):
    depth: int = 12
    engine_version: str = "Stockfish WASM"
    evals: list[ClientEvalPointIn]


class GameDetailOut(GameSummaryOut):
    pgn: str
    positions: list[MoveOut] = []
    analysis: EngineAnalysisOut | None = None


class PaginatedGamesOut(BaseModel):
    items: list[GameSummaryOut]
    total: int
    page: int
    page_size: int
    pages: int


class ColorStatsOut(BaseModel):
    games: int
    wins: int
    draws: int
    losses: int
    win_rate: float
    draw_rate: float
    loss_rate: float


class TerminationBreakdownOut(BaseModel):
    won_by: dict[str, int]
    lost_by: dict[str, int]


class TimeClassStatsOut(ColorStatsOut):
    pass


class RatingPointOut(BaseModel):
    end_time: datetime
    rating: int
    time_class: str
    result: str


class TiltBucketOut(BaseModel):
    games: int
    wins: int
    draws: int
    losses: int
    win_rate: float


class OverviewAnalyticsOut(BaseModel):
    total_games: int
    wins: int
    draws: int
    losses: int
    win_rate: float
    draw_rate: float
    loss_rate: float
    color_split: dict[str, ColorStatsOut]
    termination_breakdown: TerminationBreakdownOut
    time_class_breakdown: dict[str, TimeClassStatsOut]
    rating_history: list[RatingPointOut]
    tilt_stats: dict[str, TiltBucketOut]


class OpeningStatOut(BaseModel):
    player_color: str
    eco: str | None = None
    opening_name: str | None = None
    games: int
    wins: int
    draws: int
    losses: int
    win_rate: float
    draw_rate: float
    loss_rate: float
    avg_opponent_rating: float
    avg_ply: float
    performance_rating: int | None = None


class OpeningTreeNodeOut(BaseModel):
    move_san: str
    move_uci: str
    games: int
    wins: int
    draws: int
    losses: int
    win_rate: float
    avg_opponent_rating: float


class OpeningTreeOut(BaseModel):
    fen_key: str
    total_games: int
    moves: list[OpeningTreeNodeOut]


class PhaseTimeStatOut(BaseModel):
    phase: Literal["opening", "middlegame", "endgame"]
    moves: int
    avg_time_spent_sec: float


class PhaseAccuracyOut(BaseModel):
    analyzed_games: int
    avg_acpl: float | None = None
    opening_acpl: float | None = None
    middlegame_acpl: float | None = None
    endgame_acpl: float | None = None
    total_blunders: int = 0
    total_mistakes: int = 0
    total_inaccuracies: int = 0
    winning_positions_reached: int = 0
    conversion_rate: float | None = None
    losing_positions_reached: int = 0
    save_rate: float | None = None


class TimeManagementOut(BaseModel):
    total_games_with_clocks: int
    phase_times: list[PhaseTimeStatOut]
    time_trouble_games: int
    time_trouble_win_rate: float | None = None
    comfortable_clock_win_rate: float | None = None
    impulsive_moves: int
    total_timed_moves: int
    impulsive_move_rate: float
    phase_accuracy: PhaseAccuracyOut


class BatchAnalysisRequest(BaseModel):
    limit: int = 10
    depth: int = 14


class BatchAnalysisStatusOut(BaseModel):
    username: str
    status: Literal["idle", "running", "completed", "error"] = "idle"
    total_games: int = 0
    analyzed_games: int = 0
    puzzles_created: int = 0
    current_game_id: int | None = None
    error: str | None = None


class PersonalPuzzleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    game_id: int
    ply: int
    fen: str
    player_color: str
    played_move_uci: str
    played_move_san: str
    best_move_uci: str
    best_move_san: str
    eval_before_cp: int
    eval_after_cp: int
    win_prob_drop: float
    motif: str | None = None
    times_attempted: int
    times_solved: int
    next_review_at: datetime
    opponent_username: str | None = None
    opening_name: str | None = None


class PuzzleAttemptIn(BaseModel):
    solved: bool


class InsightItemOut(BaseModel):
    category: str
    title: str
    detail: str
    metric: str
    eco: str | None = None
    color: str | None = None


class StudyRecommendationOut(BaseModel):
    priority: Literal["high", "medium", "low"]
    title: str
    rationale: str
    action_label: str
    action_route: str


class StudyPlanOut(BaseModel):
    username: str
    games_analyzed_count: int
    total_games: int
    strengths: list[InsightItemOut]
    weaknesses: list[InsightItemOut]
    recommendations: list[StudyRecommendationOut]
