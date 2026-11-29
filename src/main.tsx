import React from 'react';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, createHashRouter, RouterProvider } from 'react-router-dom';
import { startSync } from './sync/service';
import { AccountBoundary } from './sync/AccountBoundary';
import App from './app/App';
import { AppProvider } from './app/context';
import { initialize } from './db/database';
import './styles.css';
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? (
      <div className="fatal">
        <h1>Kotoba could not open</h1>
        <p>{this.state.error}</p>
        <p>Try reloading. Browser storage must be available for Kotoba to work.</p>
        <button onClick={() => location.reload()}>Reload</button>
      </div>
    ) : (
      this.props.children
    );
  }
}
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch(() => {});
  });
}
initialize()
  .then(() => startSync())
  .then(() =>
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <ErrorBoundary>
          <RouterProvider
            router={(import.meta.env.BASE_URL === '/' ? createBrowserRouter : createHashRouter)([
              {
                path: '*',
                element: (
                  <AppProvider>
                    <AccountBoundary>
                      <App />
                    </AccountBoundary>
                  </AppProvider>
                ),
              },
            ])}
          />
        </ErrorBoundary>
      </React.StrictMode>,
    ),
  )
  .catch((error) => {
    document.getElementById('root')!.textContent =
      `Could not open local database: ${String(error)}`;
  });
