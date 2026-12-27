import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Before the app, so a page's own stylesheet comes after these and wins.
import './styles.css';
import './ui/ui.css';
import './ui/page.css';
import { App } from './App';

const root = document.getElementById('root');

if (!root) {
  throw new Error('Root element was not found');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
