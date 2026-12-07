import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { DataProvider } from './lib/DataContext'
import { ErrorBoundary, RootFallback } from './components/ErrorBoundary'
import { UpdatePrompt } from './components/UpdatePrompt'
import { SumKeys } from './components/SumKeys'
import './index.css'

// Production only: the dev server has no service worker.
if (import.meta.env.PROD) import('./components/updater').then((m) => m.startUpdater())

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary fallback={<RootFallback />}>
      <DataProvider>
        <App />
      </DataProvider>
    </ErrorBoundary>
    <UpdatePrompt />
    <SumKeys />
  </React.StrictMode>,
)
