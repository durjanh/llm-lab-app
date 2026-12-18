// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loraService } from '@/services/loraService';
import HostedFineTuning, { JOB } from './HostedFineTuning';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('how a hosted platform does the same', () => {
  it('shows the documented job and downloads the task as JSONL', async () => {
    const save = vi.spyOn(loraService, 'saveTrainingJsonl').mockResolvedValue();
    render(<HostedFineTuning />);
    expect(JOB).toMatch(/purpose="fine-tune"/);
    expect(JOB).toMatch(/fine_tuning\.jobs\.create/);
    expect(screen.getByText(/retired on 13 April 2026/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Download this task/ }));
    expect(save).toHaveBeenCalled();
  });

  it('says why a download failed', async () => {
    vi.spyOn(loraService, 'saveTrainingJsonl').mockRejectedValue(new Error('the backend is not running'));
    render(<HostedFineTuning />);
    fireEvent.click(screen.getByRole('button', { name: /Download this task/ }));
    expect(await screen.findByText('the backend is not running')).toBeTruthy();
  });
});
