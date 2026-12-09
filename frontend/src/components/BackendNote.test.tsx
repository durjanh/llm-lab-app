// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REPO } from '@/lib/author';
import { ApiClient, ApiError, NO_BACKEND } from '@/services/apiClient';
import { statusService } from '@/services/statusService';
import { Router, Go } from '@/testing/router';
import { BackendNote } from './BackendNote';
import { Footer } from './Footer';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const at = (hostname: string) => vi.stubGlobal('location', { ...location, hostname });

describe('the note when the backend is not there', () => {
  it('says nothing when the backend answers', async () => {
    vi.spyOn(statusService, 'status').mockResolvedValue({ available: true });
    render(<BackendNote />, { wrapper: MemoryRouter });
    await act(async () => {});
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('on the public site, says the backend is left out on purpose and how to run the lab', async () => {
    at('llm-lab.app');
    vi.spyOn(statusService, 'status').mockResolvedValue({ available: false });
    render(<BackendNote />, { wrapper: MemoryRouter });
    const note = await screen.findByRole('status');
    expect(note.textContent).toMatch(/runs without its backend, on purpose/);
    expect(note.textContent).toMatch(/expected, not broken/);
    expect(screen.getByRole('link', { name: 'How to run it' }).getAttribute('href')).toBe(`${REPO}#start`);
    expect(screen.getByRole('link', { name: 'The free local model' }).getAttribute('href')).toBe(
      `${REPO}#a-local-open-model-at-no-cost-per-token`,
    );
  });

  it('on this machine, says how to start the backend', async () => {
    at('127.0.0.1');
    vi.spyOn(statusService, 'status').mockResolvedValue({ available: false });
    render(<BackendNote />, { wrapper: MemoryRouter });
    expect((await screen.findByRole('status')).textContent).toMatch(/python -m backend --budget 1/);
  });

  it('asks again on each page until the backend answers, and stays hidden once hidden', async () => {
    at('llm-lab.app');
    const status = vi.spyOn(statusService, 'status').mockResolvedValue({ available: false });
    render(
      <Router>
        <BackendNote />
        <Go to="/bible" />
      </Router>,
    );
    await screen.findByRole('status');
    status.mockResolvedValue({ available: true }); // started meanwhile
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'go' })));
    expect(status).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();

    status.mockResolvedValue({ available: false });
    render(<BackendNote />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Hide this note' }));
    expect(screen.queryByRole('status')).toBeNull();
    cleanup();
    render(<BackendNote />, { wrapper: MemoryRouter });
    await act(async () => {});
    expect(screen.queryByRole('status')).toBeNull(); // for the rest of the visit
  });

  it('still hides when the browser refuses storage', async () => {
    vi.spyOn(sessionStorage, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const save = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(statusService, 'status').mockResolvedValue({ available: false });
    render(<BackendNote />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Hide this note' }));
    expect(save).toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('a call that never reached the backend', () => {
  const failWith = (status: number, data: unknown) => async (config: InternalAxiosRequestConfig) => {
    throw new AxiosError('failed', 'ERR_BAD_RESPONSE', config, null, {
      status,
      statusText: '',
      headers: {},
      config: { ...config, headers: new AxiosHeaders() },
      data,
    });
  };
  const fail = (status: number, data: unknown): Promise<ApiError> =>
    new ApiClient().get('/api/x', { adapter: failWith(status, data) }).then(
      () => {
        throw new Error('expected the call to fail');
      },
      (e: ApiError) => e,
    );

  it('says the backend is not running, with no status a page could take for "the backend is out of date"', async () => {
    for (const body of ['<!doctype html><h1>404</h1>', '']) {
      const e = await fail(404, body); // the static host's page, or the dev proxy finding nothing
      expect(e).toBeInstanceOf(ApiError);
      expect(e.message).toBe(NO_BACKEND);
      expect([e.status, e.type]).toEqual([undefined, 'no_backend']);
      expect(e.message).not.toContain('404');
    }
  });

  it('keeps the backend’s own answers as they were', async () => {
    expect((await fail(404, { detail: 'Not Found' })).message).toBe('HTTP 404');
    const e = await fail(429, { error: { message: 'Over the budget.', type: 'budget' } });
    expect([e.message, e.status, e.type]).toEqual(['Over the budget.', 429, 'budget']);
  });

  it('reads a streamed reply that is not JSON as no backend too', async () => {
    const e = await fail(404, new Blob(['<html>not found</html>']));
    expect(e.message).toBe(NO_BACKEND);
  });
});

describe('the deployed version', () => {
  it('shows in the footer when the deploy set one, and not otherwise', () => {
    render(<Footer />);
    expect(screen.queryByTitle(/version deployed/)).toBeNull();
    cleanup();
    vi.stubEnv('VITE_LAB_VERSION', 'v20261209.1');
    render(<Footer />);
    expect(screen.getByTitle(/version deployed/).textContent).toBe('v20261209.1');
  });
});
