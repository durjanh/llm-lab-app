// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from './apiClient';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('ApiClient.saveFile', () => {
  it('fetches the file with the lab header and saves it under the name given', async () => {
    vi.useFakeTimers();
    const client = new ApiClient();
    const file = new Blob(['{"a":1}']);
    const blob = vi.spyOn(client, 'blob').mockResolvedValue(file);
    URL.createObjectURL = vi.fn(() => 'blob:saved');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await client.saveFile('/api/things/1.json', 'thing.json');
    expect(blob).toHaveBeenCalledWith('/api/things/1.json');
    expect(URL.createObjectURL).toHaveBeenCalledWith(file);
    expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe('thing.json');
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:saved');
  });
});
