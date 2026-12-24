import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/index.css';
import { installDolbyAudioBridge } from './core/dolbyAudioBridge';
import { App } from './App';

installDolbyAudioBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
