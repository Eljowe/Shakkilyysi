import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import HomePage from "./pages/HomePage";

const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const ExplorerPage = lazy(() => import("./pages/ExplorerPage"));
const AnalysisPage = lazy(() => import("./pages/AnalysisPage"));
const PuzzlesPage = lazy(() => import("./pages/PuzzlesPage"));
const StudyPlanPage = lazy(() => import("./pages/StudyPlanPage"));

function RouteFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#161512] text-xs text-[#9c9689]">
      Loading view...
    </div>
  );
}

export default function App() {
  return (
    <div className="min-h-dvh bg-[#161512] pt-[env(safe-area-inset-top)] text-[#edebe6]">
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/player/:username" element={<DashboardPage />} />
          <Route path="/player/:username/explorer" element={<ExplorerPage />} />
          <Route path="/player/:username/puzzles" element={<PuzzlesPage />} />
          <Route path="/player/:username/study-plan" element={<StudyPlanPage />} />
          <Route path="/player/:username/analysis" element={<AnalysisPage />} />
          <Route path="/player/:username/game/:gameId" element={<AnalysisPage />} />
          <Route path="/game/:gameId" element={<AnalysisPage />} />
          <Route path="/analysis" element={<AnalysisPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </div>
  );
}
