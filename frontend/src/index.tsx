import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import './template-theme.css'; // Import the new template theme
import reportWebVitals from './reportWebVitals';

if (process.env.NODE_ENV === 'production') {
  console.log = () => undefined;
  console.info = () => undefined;
  console.debug = () => undefined;
  console.warn = () => undefined;
}

// A shared AR link opens only the phone viewer, so phones skip loading the
// rest of Studio and never need to sign in.
const App = React.lazy(() => import('./App'));
const PhoneViewerPage = React.lazy(() => import('./components/ar/PhoneViewerPage'));
const phoneToken = /^\/ar\/([^/]+)\/?$/.exec(window.location.pathname)?.[1];

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement
);
root.render(
  <React.StrictMode>
    <React.Suspense fallback={null}>
      {phoneToken ? <PhoneViewerPage token={decodeURIComponent(phoneToken)} /> : <App />}
    </React.Suspense>
  </React.StrictMode>
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals();
