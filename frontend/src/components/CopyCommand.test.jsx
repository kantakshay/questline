import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CopyCommand from './CopyCommand';

describe('CopyCommand', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('copies the command and confirms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<CopyCommand command="git clone x.git" label="Copy clone command" />);
    expect(screen.getByText('git clone x.git')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy clone command' }));
    expect(await screen.findByText('Copied!')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith('git clone x.git');
  });

  it('shows a manual-copy hint when the clipboard is refused', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<CopyCommand command="git clone x.git" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
    expect(await screen.findByText('Select & copy')).toBeTruthy();
  });

  it('also copes with no clipboard API at all (plain http)', async () => {
    vi.stubGlobal('navigator', {});
    render(<CopyCommand command="git clone x.git" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
    expect(await screen.findByText('Select & copy')).toBeTruthy();
  });
});
