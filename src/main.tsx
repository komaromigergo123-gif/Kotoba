import React from 'react';
import ReactDOM from 'react-dom/client';
import {
  createBrowserRouter,
  createHashRouter,
  RouterProvider,
  useRouteError,
} from 'react-router-dom';
import { timed } from './app/startup';
import { AccountBoundary } from './sync/AccountBoundary';
import App from './app/App';
import { AppProvider } from './app/context';
import { initialize } from './db/database';
import './styles.css';
function RouteFailure() {
  const error = useRouteError();
  React.useEffect(() => window.kotobaStartup?.fail('page-render', error), [error]);
  return null;
}
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? null : this.props.children;
  }
  componentDidCatch(error: Error) {
    window.kotobaStartup?.fail('react-render', error);
  }
}
timed('database-initialize', initialize)
  .then(() =>
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <ErrorBoundary>
          <RouterProvider
            router={(import.meta.env.BASE_URL === '/' ? createBrowserRouter : createHashRouter)([
              {
                path: '*',
                errorElement: <RouteFailure />,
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
    console.error('Kotoba initialization failed', error);
    window.kotobaStartup?.fail('database-initialize', error);
  });
