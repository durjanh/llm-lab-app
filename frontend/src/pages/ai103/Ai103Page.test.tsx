// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import Ai103Page from './Ai103Page';

afterEach(cleanup);

describe('Ai103Page', () => {
  it('points on to the AB-100 and AI-200 exam maps', () => {
    render(<Ai103Page />);
    expect(screen.getByRole('link', { name: 'the AB-100 exam map' }).getAttribute('href')).toBe('/ab-100');
    expect(screen.getByRole('link', { name: 'the AI-200 exam map' }).getAttribute('href')).toBe('/ai-200');
  });
});
