import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Before App, so a page stylesheet can adjust a shared part.
import './styles.css';
import './ui/ui.css';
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
