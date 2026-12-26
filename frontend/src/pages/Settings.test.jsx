import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Settings from './Settings';
import * as api from '../api/client';

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal()),
  listApiTokens: vi.fn(),
  createApiToken: vi.fn(),
  revokeApiToken: vi.fn(),
}));

const LAPTOP = {
  id: '0190a0b0-0000-7000-8000-000000000001',
  name: 'laptop',
  hint: 'ql_pat_…abcd',
  createdAt: '2026-12-20T10:00:00Z',
  lastUsedAt: null,
};

describe('Settings: CLI tokens', () => {
  beforeEach(() => vi.spyOn(window, 'confirm').mockReturnValue(true));
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('lists tokens by name and hint only', async () => {
    api.listApiTokens.mockResolvedValue([LAPTOP]);
    render(<Settings />);
    const list = await screen.findByRole('list', { name: 'Your tokens' });
    expect(within(list).getByText('laptop')).toBeTruthy();
    expect(within(list).getByText(/ql_pat_…abcd/)).toBeTruthy();
    expect(within(list).getByText(/last used never/)).toBeTruthy();
  });

  it('creates a token and shows the secret once, with a copy button', async () => {
    api.listApiTokens.mockResolvedValue([]);
    api.createApiToken.mockResolvedValue({ ...LAPTOP, name: 'work pc', token: 'ql_pat_SECRET123' });
    render(<Settings />);
    await screen.findByText('No tokens yet.');

    fireEvent.change(screen.getByLabelText('Token name'), { target: { value: '  work pc  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));

    await waitFor(() => expect(api.createApiToken).toHaveBeenCalledWith('work pc'));
    const secret = await screen.findByRole('status');
    expect(within(secret).getByText('ql_pat_SECRET123')).toBeTruthy();
    expect(within(secret).getByRole('button', { name: 'Copy token' })).toBeTruthy();
    // The list shows the new token but never the secret itself.
    const list = screen.getByRole('list', { name: 'Your tokens' });
    expect(within(list).getByText('work pc')).toBeTruthy();
    expect(within(list).queryByText(/SECRET123/)).toBeNull();
    expect(screen.getByLabelText('Token name').value).toBe('');
  });

  it('refuses a blank name without calling the API', async () => {
    api.listApiTokens.mockResolvedValue([]);
    render(<Settings />);
    await screen.findByText('No tokens yet.');
    fireEvent.change(screen.getByLabelText('Token name'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      expect.stringMatching(/Give the token a name/),
    );
    expect(api.createApiToken).not.toHaveBeenCalled();
  });

  it('shows the server error when creating fails (e.g. too many tokens)', async () => {
    api.listApiTokens.mockResolvedValue([]);
    api.createApiToken.mockRejectedValue(new api.ApiError(409, 'you already have 10 tokens; revoke one first'));
    render(<Settings />);
    await screen.findByText('No tokens yet.');
    fireEvent.change(screen.getByLabelText('Token name'), { target: { value: 'eleventh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'you already have 10 tokens; revoke one first',
    );
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('revokes a token after confirmation', async () => {
    api.listApiTokens.mockResolvedValue([LAPTOP]);
    api.revokeApiToken.mockResolvedValue(null);
    render(<Settings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke laptop' }));
    await waitFor(() => expect(api.revokeApiToken).toHaveBeenCalledWith(LAPTOP.id));
    expect(await screen.findByText('No tokens yet.')).toBeTruthy();
  });

  it('does nothing if the revoke is not confirmed', async () => {
    window.confirm.mockReturnValue(false);
    api.listApiTokens.mockResolvedValue([LAPTOP]);
    render(<Settings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke laptop' }));
    expect(api.revokeApiToken).not.toHaveBeenCalled();
    expect(screen.getByText('laptop')).toBeTruthy();
  });
});
