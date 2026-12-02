import React, { useEffect, useState } from 'react';
import { arShareService, ArShareSummary } from '../../services/arShare.service';

const page: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  height: '100dvh',
  margin: 0,
  fontFamily: 'system-ui, -apple-system, sans-serif',
  background: '#f4f5f7',
  color: '#1d2433',
};

const arButton: React.CSSProperties = {
  position: 'absolute',
  left: '50%',
  bottom: 24,
  transform: 'translateX(-50%)',
  padding: '14px 28px',
  border: 'none',
  borderRadius: 28,
  background: '#3641f5',
  color: '#fff',
  fontSize: 17,
  fontWeight: 600,
  whiteSpace: 'nowrap',
};

interface PhoneViewerPageProps {
  token: string;
}

/**
 * The page a shared AR link opens on a phone: the scene and an AR button,
 * without signing in. model-viewer starts AR with WebXR or Google's Scene
 * Viewer on Android and AR Quick Look on iPhone.
 */
const PhoneViewerPage: React.FC<PhoneViewerPageProps> = ({ token }) => {
  const [share, setShare] = useState<ArShareSummary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Scene · SpatialDSL Studio';
    import('@google/model-viewer').catch(() => setError('The 3D viewer could not be loaded.'));
    arShareService.describe(token).then(setShare).catch(reason => {
      setError(reason instanceof Error ? reason.message : 'This scene link could not be opened.');
    });
  }, [token]);

  if (error) {
    return (
      <main style={{ ...page, justifyContent: 'center', padding: 24, textAlign: 'center' }}>
        <h1 style={{ fontSize: 20 }}>Scene not available</h1>
        <p>{error}</p>
      </main>
    );
  }
  if (!share) {
    return <main style={{ ...page, justifyContent: 'center', textAlign: 'center' }}><p>Loading the scene…</p></main>;
  }

  const expiresAt = new Date(share.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <main style={page}>
      <header style={{ padding: '12px 16px' }}>
        <h1 style={{ fontSize: 18, margin: 0 }}>{share.title}</h1>
        <p style={{ fontSize: 13, margin: '4px 0 0', color: '#5b6478' }}>
          Drag to turn the scene. Tap the button to place it in your room. This link works until {expiresAt}.
        </p>
      </header>
      <model-viewer
        src={share.formats.includes('glb') ? arShareService.sceneUrl(token, 'glb') : undefined}
        ios-src={share.formats.includes('usdz') ? arShareService.sceneUrl(token, 'usdz') : undefined}
        alt={share.title}
        ar
        ar-modes="webxr scene-viewer quick-look"
        autoplay
        camera-controls
        touch-action="pan-y"
        shadow-intensity="1"
        style={{ flex: 1, width: '100%', position: 'relative' }}
      >
        <button slot="ar-button" type="button" style={arButton}>View in your room</button>
      </model-viewer>
    </main>
  );
};

export default PhoneViewerPage;
