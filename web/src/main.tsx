import './lib/probe/auto.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './app.css';

const container = document.getElementById('root');
if (container === null) throw new Error('#root element is missing');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
