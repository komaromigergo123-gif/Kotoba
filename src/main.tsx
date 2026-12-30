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
import { recordProblem } from './diagnostics/problems';
import { resumeSpeed } from './diagnostics/speed';
import { PageProblem, RuntimeProblems } from './diagnostics/RuntimeProblems';
import { OutdatedTab } from './pwa/OutdatedTab';
import { startAppearance } from './appearance/store';
import './styles.css';
/** Before Kotoba has opened, a failure belongs to the launch panel; afterwards to the page. */
const report = (stage: string, error: unknown) => {
  window.kotobaStartup?.fail(stage, error);
  recordProblem(stage, error);
};
const opened = () => window.kotobaStartup?.isReady() ?? false;
function RouteFailure() {
  const error = useRouteError();
  React.useEffect(() => report('page-render', error), [error]);
  return opened() ? <PageProblem /> : null;
}
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? opened() && <PageProblem /> : this.props.children;
  }
  componentDidCatch(error: Error) {
    report('react-render', error);
  }
}
resumeSpeed();
startAppearance();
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
                    <RuntimeProblems />
                    <OutdatedTab />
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
