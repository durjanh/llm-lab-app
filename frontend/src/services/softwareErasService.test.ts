import { describe, expect, it, vi } from 'vitest';
import { SoftwareErasService } from './softwareErasService';

describe('the software eras service', () => {
  it('sends a prompt with its reviews, and the countries to name, through the lab routes', async () => {
    const post = vi.fn(async (path: string, body: unknown) => ({ path, body }));
    const svc = new SoftwareErasService({ post } as never);
    expect(await svc.classify('p', ['r'], 'm')).toEqual({
      path: '/api/software-eras/classify',
      body: { prompt: 'p', reviews: ['r'], model: 'm' },
    });
    const countries = [{ topics: ['go'], places: ['golang/go'] }];
    expect(await svc.names(countries)).toEqual({
      path: '/api/software-eras/names',
      body: { countries, model: undefined },
    });
  });
});
