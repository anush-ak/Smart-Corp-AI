import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { startBackendWarmup } from './utils/apiWarmup';
import './index.css';

startBackendWarmup();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
