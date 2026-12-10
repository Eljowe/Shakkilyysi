export interface PlayerOut {
  id: number;
  username: string;
  avatar_url: string | null;
  title: string | null;
  ratings: Record<string, unknown> | null;
  last_synced_at: string | null;
  total_games: number;
}

export interface SyncStatusOut {
  username: string;
  status: "idle" | "running" | "completed" | "error";
  total_months: number;
  synced_months: number;
  new_games: number;
  current_month: string | null;
  error: string | null;
}

export interface GameSummaryOut {
  id: number;
  chesscom_url: string;
  end_time: string;
  time_class: string;
  time_control: string;
  rated: boolean;
  player_color: "white" | "black";
  result: "win" | "loss" | "draw";
  termination: string;
  player_rating: number;
  opponent_username: string;
  opponent_rating: number;
  eco: string | null;
  opening_name: string | null;
  ply_count: number;
  chesscom_accuracy: number | null;
  opening_win_rate: number | null;
}

export type GameSortBy =
  | "newest"
  | "oldest"
  | "lowest_opening_win_rate"
  | "highest_opening_win_rate"
  | "opponent_rating_desc"
  | "accuracy_asc";

export interface MoveOut {
  ply: number;
  fen_key: string;
  move_uci: string;
  move_san: string;
  clock_remaining_sec: number | null;
  time_spent_sec: number | null;
}

export interface MoveEvalOut {
  ply: number;
  cp: number | null;
  mate: number | null;
  best_move_uci: string | null;
  win_prob: number | null;
  classification: "best" | "good" | "inaccuracy" | "mistake" | "blunder" | null;
}

export interface EngineAnalysisOut {
  game_id: number;
  depth: number;
  engine_version: string;
  evals: MoveEvalOut[];
  acpl: number;
  accuracy: number | null;
  opening_acpl: number | null;
  middlegame_acpl: number | null;
  endgame_acpl: number | null;
  blunders: number;
  mistakes: number;
  inaccuracies: number;
}

export interface GameDetailOut extends GameSummaryOut {
  pgn: string;
  positions: MoveOut[];
  analysis: EngineAnalysisOut | null;
}

export interface PaginatedGamesOut {
  items: GameSummaryOut[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface ColorStatsOut {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
  draw_rate: number;
  loss_rate: number;
}

export interface TerminationBreakdownOut {
  won_by: Record<string, number>;
  lost_by: Record<string, number>;
}

export interface RatingPointOut {
  end_time: string;
  rating: number;
  time_class: string;
  result: string;
}

export interface TiltBucketOut {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
}

export interface OverviewAnalyticsOut {
  total_games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
  draw_rate: number;
  loss_rate: number;
  color_split: Record<string, ColorStatsOut>;
  termination_breakdown: TerminationBreakdownOut;
  time_class_breakdown: Record<string, ColorStatsOut>;
  rating_history: RatingPointOut[];
  tilt_stats: Record<string, TiltBucketOut>;
}

export interface OpeningStatOut {
  player_color: "white" | "black";
  eco: string | null;
  opening_name: string | null;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
  draw_rate: number;
  loss_rate: number;
  avg_opponent_rating: number;
  avg_ply: number;
  performance_rating: number | null;
}

export interface OpeningTreeNodeOut {
  move_san: string;
  move_uci: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
  avg_opponent_rating: number;
}

export interface OpeningTreeOut {
  fen_key: string;
  total_games: number;
  moves: OpeningTreeNodeOut[];
}

export interface PhaseTimeStatOut {
  phase: "opening" | "middlegame" | "endgame";
  moves: number;
  avg_time_spent_sec: number;
}

export interface PhaseAccuracyOut {
  analyzed_games: number;
  avg_acpl: number | null;
  opening_acpl: number | null;
  middlegame_acpl: number | null;
  endgame_acpl: number | null;
  total_blunders: number;
  total_mistakes: number;
  total_inaccuracies: number;
  winning_positions_reached: number;
  conversion_rate: number | null;
  losing_positions_reached: number;
  save_rate: number | null;
}

export interface TimeManagementOut {
  total_games_with_clocks: number;
  phase_times: PhaseTimeStatOut[];
  time_trouble_games: number;
  time_trouble_win_rate: number | null;
  comfortable_clock_win_rate: number | null;
  impulsive_moves: number;
  total_timed_moves: number;
  impulsive_move_rate: number;
  phase_accuracy: PhaseAccuracyOut;
}

export interface BatchAnalysisStatusOut {
  username: string;
  status: "idle" | "running" | "completed" | "error";
  total_games: number;
  analyzed_games: number;
  puzzles_created: number;
  current_game_id: number | null;
  error: string | null;
}

export interface PersonalPuzzleOut {
  id: number;
  game_id: number;
  ply: number;
  fen: string;
  player_color: "white" | "black";
  played_move_uci: string;
  played_move_san: string;
  best_move_uci: string;
  best_move_san: string;
  eval_before_cp: number;
  eval_after_cp: number;
  win_prob_drop: number;
  motif: string | null;
  times_attempted: number;
  times_solved: number;
  next_review_at: string;
  opponent_username: string | null;
  opening_name: string | null;
}

export interface GameFilters {
  color?: string;
  time_class?: string;
  rated?: boolean;
  result?: string;
  eco?: string;
  search?: string;
  date_from?: string;
  date_to?: string;
}

export interface InsightItemOut {
  category: string;
  title: string;
  detail: string;
  metric: string;
  eco: string | null;
  color: string | null;
}

export interface StudyRecommendationOut {
  priority: "high" | "medium" | "low";
  title: string;
  rationale: string;
  action_label: string;
  action_route: string;
}

export interface TheoryMoveOut {
  san: string;
  uci: string;
  games: number;
  white_pct: number;
  draw_pct: number;
  black_pct: number;
}

export interface OpeningTheoryOut {
  opening: { eco: string; name: string } | null;
  moves: TheoryMoveOut[];
  available: boolean;
}

export interface BucketStatOut {
  label: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  win_rate: number;
}

export interface AdvancedAnalyticsOut {
  time_of_day: BucketStatOut[];
  opponent_bands: BucketStatOut[];
  endgames: BucketStatOut[];
}

export interface StudyPlanOut {
  username: string;
  games_analyzed_count: number;
  total_games: number;
  strengths: InsightItemOut[];
  weaknesses: InsightItemOut[];
  recommendations: StudyRecommendationOut[];
}

export interface RepertoireDrillOut {
  id: string;
  fen: string;
  player_color: "white" | "black";
  ply: number;
  eco: string | null;
  opening_name: string | null;
  weak_move_san: string;
  weak_move_uci: string;
  weak_win_rate: number;
  weak_games: number;
  best_move_san: string;
  best_move_uci: string;
  source: "your_games" | "lichess_theory";
}

export interface EndgameDrillOut {
  id: string;
  game_id: number;
  fen: string;
  player_color: "white" | "black";
  ply: number;
  endgame_type: string;
  result: string;
  opponent_username: string;
  opening_name: string | null;
}
