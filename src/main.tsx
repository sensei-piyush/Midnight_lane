import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource-variable/manrope/index.css';
import './styles/base.css';
import './styles/journey.css';
import './styles/promise.css';
import './styles/wall.css';
import './styles/auth.css';
import './styles/nav.css';
import './styles/admin.css';
import App from './App';
import AdminApp from './components/AdminApp';

const container = document.getElementById('root');
if (!container) throw new Error('Root element was not found');

const isAdminRoute = window.location.pathname.startsWith('/admin');

createRoot(container).render(
  <StrictMode>{isAdminRoute ? <AdminApp /> : <App />}</StrictMode>,
);

// Remove the static boot label as soon as React has painted its first frame.
requestAnimationFrame(() => {
  document.getElementById('boot')?.remove();
});
