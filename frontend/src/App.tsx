import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import HomePage from "./pages/HomePage";
import OfflineBanner from "./components/OfflineBanner";
import { LoadingSpinner } from "./components/LoadingStates";

export const preloadDashboard = () => import("./pages/DashboardPage");
export const preloadExplorer = () => import("./pages/ExplorerPage");
export const preloadAnalysis = () => import("./pages/AnalysisPage");
export const preloadPuzzles = () => import("./pages/PuzzlesPage");
export const preloadStudyPlan = () => import("./pages/StudyPlanPage");

const DashboardPage = lazy(preloadDashboard);
const ExplorerPage = lazy(preloadExplorer);
const AnalysisPage = lazy(preloadAnalysis);
const PuzzlesPage = lazy(preloadPuzzles);
const StudyPlanPage = lazy(preloadStudyPlan);

function RouteFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#161512]">
      <LoadingSpinner label="Opening view..." />
    </div>
  );
}

export default function App() {
  return (
    <div className="min-h-[calc(100dvh-max(env(safe-area-inset-top,0px),var(--safe-area-inset-top,0px)))] bg-[#161512] text-[#edebe6]">
      <OfflineBanner />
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
