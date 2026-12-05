import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { RequireAuth } from './lib/auth.jsx';
import { Layout } from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Projects from './pages/Projects.jsx';
import ProjectDetail from './pages/ProjectDetail.jsx';
import BuildingView from './pages/BuildingView.jsx';
import DailyProgress from './pages/DailyProgress.jsx';
import Tasks from './pages/Tasks.jsx';
import Workforce from './pages/Workforce.jsx';
import Inventory from './pages/Inventory.jsx';
import Financials from './pages/Financials.jsx';
import QualitySafety from './pages/QualitySafety.jsx';
import Reports from './pages/Reports.jsx';
import AIAssistant from './pages/AIAssistant.jsx';
import Settings from './pages/Settings.jsx';

function Protected({ children, perm }) {
  return (
    <RequireAuth perm={perm}>
      <Layout>{children}</Layout>
    </RequireAuth>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="/dashboard" element={<Protected perm="dashboard.view"><Dashboard /></Protected>} />
      <Route path="/projects" element={<Protected perm="projects.view"><Projects /></Protected>} />
      <Route path="/projects/:id" element={<Protected perm="projects.view"><ProjectDetail /></Protected>} />
      <Route path="/building" element={<Protected perm="building.view"><BuildingView /></Protected>} />
      <Route path="/building/:id" element={<Protected perm="building.view"><BuildingView /></Protected>} />
      <Route path="/progress" element={<Protected perm="progress.view"><DailyProgress /></Protected>} />
      <Route path="/tasks" element={<Protected perm="tasks.view"><Tasks /></Protected>} />
      <Route path="/workforce" element={<Protected perm="workforce.view"><Workforce /></Protected>} />
      <Route path="/inventory" element={<Protected perm="inventory.view"><Inventory /></Protected>} />
      <Route path="/financials" element={<Protected perm="costs.view"><Financials /></Protected>} />
      <Route path="/quality" element={<Protected perm="quality.view"><QualitySafety /></Protected>} />
      <Route path="/reports" element={<Protected perm="reports.view"><Reports /></Protected>} />
      <Route path="/ai" element={<Protected perm="ai.use"><AIAssistant /></Protected>} />
      <Route path="/settings" element={<Protected perm="profile.manage"><Settings /></Protected>} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}
