import React from 'react';
import { TextEncoder } from 'util';
import { render, screen } from '@testing-library/react';
import { ViewOnPhoneDialog } from '../../components/codegeneration/components/ViewOnPhoneDialog';
import PhoneViewerPage from '../../components/ar/PhoneViewerPage';
import { arShareService } from '../../services/arShare.service';

jest.mock('@google/model-viewer', () => ({}));

// jsdom lacks TextEncoder, which the QR code library uses.
Object.assign(global, { TextEncoder });
jest.mock('../../services/arShare.service', () => {
  const actual = jest.requireActual('../../services/arShare.service');
  return { ...actual, arShareService: { ...actual.arShareService, create: jest.fn(), describe: jest.fn() } };
});

const files = [
  { filename: 'warehouse_ar.usdz', content: 'UEsDBA==', kind: 'packed' as const, entries: ['warehouse_ar.usda'] },
  { filename: 'warehouse_ar.glb', content: 'Z2xURg==', kind: 'packed' as const },
];
const expiresAt = '2026-12-01T13:00:00.000Z';

describe('ViewOnPhoneDialog', () => {
  it('previews the scene and shows a QR code for the phone link', async () => {
    jest.mocked(arShareService.create).mockResolvedValue({ token: 'phone-token', title: 'WarehouseModel', expiresAt, formats: ['glb', 'usdz'] });
    jest.mocked(URL.createObjectURL).mockReturnValue('blob:preview');

    const { container } = render(<ViewOnPhoneDialog projectId="project-1" title="WarehouseModel" files={files} onClose={jest.fn()} />);

    expect(await screen.findByAltText('QR code that opens the scene on a phone')).toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/));
    expect(arShareService.create).toHaveBeenCalledWith('project-1', 'WarehouseModel', [
      { filename: 'warehouse_ar.usdz', content: 'UEsDBA==' },
      { filename: 'warehouse_ar.glb', content: 'Z2xURg==' },
    ]);
    expect(screen.getByRole('link', { name: `${window.location.origin}/ar/phone-token` })).toBeInTheDocument();
    expect(screen.getByText(/opens only this scene, needs no sign-in, and stops working at/)).toBeInTheDocument();
    expect(container.ownerDocument.querySelector('model-viewer')).toHaveAttribute('src', 'blob:preview');
  });

  it('explains why a link could not be made', async () => {
    jest.mocked(arShareService.create).mockRejectedValue(new Error('Project capability required: codegen.execute'));

    render(<ViewOnPhoneDialog projectId="project-1" title="WarehouseModel" files={files} onClose={jest.fn()} />);

    expect(await screen.findByText('Project capability required: codegen.execute')).toBeInTheDocument();
  });
});

describe('PhoneViewerPage', () => {
  it('shows the shared scene with an AR button and nothing else of Studio', async () => {
    jest.mocked(arShareService.describe).mockResolvedValue({ title: 'WarehouseModel', expiresAt, formats: ['glb', 'usdz'] });

    const { container } = render(<PhoneViewerPage token="phone-token" />);

    expect(await screen.findByRole('heading', { name: 'WarehouseModel' })).toBeInTheDocument();
    const viewer = container.querySelector('model-viewer')!;
    expect(viewer.getAttribute('src')).toMatch(/\/ar-shares\/phone-token\/scene\.glb$/);
    expect(viewer.getAttribute('ios-src')).toMatch(/\/ar-shares\/phone-token\/scene\.usdz$/);
    expect(viewer.getAttribute('ar-modes')).toBe('webxr scene-viewer quick-look');
    expect(screen.getByRole('button', { name: 'View in your room' })).toBeInTheDocument();
    expect(screen.queryByText('Logout')).not.toBeInTheDocument();
    expect(arShareService.describe).toHaveBeenCalledWith('phone-token');
  });

  it('tells the viewer when the link has expired', async () => {
    jest.mocked(arShareService.describe).mockRejectedValue(new Error('This scene link has expired. Make a new QR code in Studio.'));

    render(<PhoneViewerPage token="old-token" />);

    expect(await screen.findByText('Scene not available')).toBeInTheDocument();
    expect(screen.getByText('This scene link has expired. Make a new QR code in Studio.')).toBeInTheDocument();
  });
});
