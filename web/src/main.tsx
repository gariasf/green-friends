import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@fontsource-variable/nunito-sans';
import '@fontsource-variable/nunito-sans/wght-italic.css';
import '@fontsource/young-serif';

import { App } from './App';
import './app.css';

// route.ts restores scroll itself: the browser's own would be kept under the wrong entry.
history.scrollRestoration = 'manual';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
