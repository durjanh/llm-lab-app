// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { researchTeamService } from '@/services/researchTeamService';
import { statusService } from '@/services/statusService';
import ResearchTeamPage from './ResearchTeamPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the research team page', () => {
  it('shows the server message when the team details cannot load', async () => {
    vi.spyOn(researchTeamService, 'info').mockRejectedValue(new Error('Team unavailable'));
    vi.spyOn(researchTeamService, 'runs').mockResolvedValue([]);
    vi.spyOn(statusService, 'status').mockResolvedValue({ available: true, default_model: 'claude-haiku-5-5', models: [] });
    render(<ResearchTeamPage />);
    expect(await screen.findByText('Team unavailable')).toBeTruthy();
  });
});
