// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hotelService, type Board, type HotelInfo } from '@/services/hotelService';
import { statusService } from '@/services/statusService';
import HotelPage from './HotelPage';

const INFO: HotelInfo = {
  hotel: { name: 'The Lantern', town: 'Whitby', check_in_time: '15:00', check_out_time: '10:00', policies: [] },
  room_types: [],
  tools: [],
  instructions: '',
  samples: [],
  today: '2026-12-10',
  model: 'claude-haiku-5-5',
  delivery: { email: 'outbox', sms: 'outbox' },
};
const BOARD: Board = { today: '2026-12-10', nights: [], rooms: [], bookings: [], outbox: [], audit: [] };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('HotelPage', () => {
  it('lists the models, marks the Azure ones, and shows what the chat has cost', async () => {
    vi.spyOn(hotelService, 'info').mockResolvedValue(INFO);
    vi.spyOn(hotelService, 'board').mockResolvedValue(BOARD);
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: ['claude-haiku-5-5', 'gpt-5.4-mini'] } as never);
    render(<HotelPage />);
    expect(await screen.findByRole('option', { name: 'gpt-5.4-mini (Azure OpenAI)' })).toBeTruthy();
    expect(screen.getByText(/This conversation: \$0\.0000/)).toBeTruthy();
  });

  it('shows the server message when the hotel cannot load', async () => {
    vi.spyOn(hotelService, 'info').mockRejectedValue(new Error('the hotel is shut'));
    vi.spyOn(hotelService, 'board').mockResolvedValue(BOARD);
    vi.spyOn(statusService, 'status').mockResolvedValue({ models: [] } as never);
    render(<HotelPage />);
    expect(await screen.findByText('the hotel is shut')).toBeTruthy();
  });
});
