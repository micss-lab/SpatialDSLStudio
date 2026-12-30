import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import Sidebar from '../../components/layout/Sidebar';
import { ProjectOverviewPage } from '../../components/projects/ProjectOverviewPage';

jest.mock('react-router-dom', () => {
  const { forwardRef } = jest.requireActual('react');
  return {
    Link: forwardRef(({ to, children, ...rest }: any, ref: any) => <a ref={ref} href={to} {...rest}>{children}</a>),
    useLocation: () => ({ pathname: '/projects/p1' }),
  };
}, { virtual: true });
jest.mock('../../contexts/ProjectContext', () => {
  const project = { id: 'p1', name: 'Mine', status: 'ACTIVE', role: 'MODELER' };
  return { useProject: () => ({ project, openProject: jest.fn() }) };
});
jest.mock('../../services/project.service', () => ({ projectService: { list: () => new Promise(() => undefined) } }));
jest.mock('../../components/layout/NotificationBell', () => ({ NotificationBell: () => null }));

it.each([['open', 'false'], ['closed', 'true']])('names every link and button of the %s sidebar', (_name, collapsed) => {
  localStorage.setItem('spatialdsl.sidebar.collapsed', collapsed);
  const onLogout = jest.fn();
  render(<Sidebar user={null} isAdmin={false} onLogout={onLogout} onRoleRequest={jest.fn()} />);

  const pages = within(screen.getByRole('navigation', { name: 'Project pages' }));
  expect(pages.getByRole('link', { name: 'Code Generation' })).toHaveAttribute('href', '/projects/p1/code-generation');
  expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/projects/p1/help');
  expect(screen.getByRole('button', { name: 'Request Role' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
  expect(onLogout).toHaveBeenCalledTimes(1);
});

it('leads from the project overview to the behaviours, the code and the results', () => {
  render(<ProjectOverviewPage />);
  [['Behaviours', 'behaviours'], ['Code Generation', 'code-generation'], ['Simulation Results', 'simulation-results']].forEach(([label, path]) =>
    expect(screen.getByRole('link', { name: `Open ${label}` })).toHaveAttribute('href', `/projects/p1/${path}`));
});
