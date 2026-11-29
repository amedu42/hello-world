import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import PortalApp from './portal/PortalApp.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      {/* The client portal is a separate app with its own login. */}
      {window.location.pathname.startsWith('/portal') ? <PortalApp /> : <App />}
    </BrowserRouter>
  </React.StrictMode>
);

// Register the service worker (production builds only) so the app can be installed.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
