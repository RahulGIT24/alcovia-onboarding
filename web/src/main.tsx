// Entry point: one React app, two kinds of pages.
//   /admin/*   the ops panel (internal)
//   /f, /d, /app  what parents and students see (links from WhatsApp / SMS / email)
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AdminProvider } from './lib/admin';
import { Layout } from './components/Layout';
import { PipelinePage } from './pages/Pipeline';
import { StudentPage } from './pages/Student';
import { AttentionPage } from './pages/Attention';
import { OutboxPage } from './pages/Outbox';
import { SchedulerPage } from './pages/Scheduler';
import { AddStudentPage } from './pages/AddStudent';
import { SettingsPage } from './pages/Settings';
import { QuestionsPage } from './pages/Questions';
import { ParentFormPage } from './pages/public/ParentForm';
import { DownloadPage } from './pages/public/Download';
import { StudentAppPage } from './pages/public/StudentApp';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Navigate to="/admin" replace />} />
      <Route path="/admin" element={<AdminProvider><Layout /></AdminProvider>}>
        <Route index element={<PipelinePage />} />
        <Route path="students/:id" element={<StudentPage />} />
        <Route path="attention" element={<AttentionPage />} />
        <Route path="outbox" element={<OutboxPage />} />
        <Route path="jobs" element={<SchedulerPage />} />
        <Route path="new" element={<AddStudentPage />} />
        <Route path="questions" element={<QuestionsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="/f/:token" element={<ParentFormPage />} />
      <Route path="/d/:token" element={<DownloadPage />} />
      <Route path="/app" element={<StudentAppPage />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  </BrowserRouter>,
);
