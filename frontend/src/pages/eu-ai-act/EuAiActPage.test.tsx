// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import EuAiActPage from './EuAiActPage';

afterEach(cleanup);

const tier = () => (document.querySelector('.ai-tier') as HTMLElement).textContent;

describe('the EU AI Act page', () => {
  it('updates the tier as questions are answered, by example or by hand', () => {
    render(<EuAiActPage />);
    expect(tier()).toBe('Minimal risk');
    fireEvent.click(screen.getByRole('button', { name: 'Screening job applications' }));
    expect(tier()).toBe('High-risk');
    expect(screen.getByText('Fundamental rights impact assessment')).toBeTruthy(); // deployer duties
    fireEvent.click(screen.getByLabelText(/Provider: you build it/));
    expect(screen.getByText('Conformity assessment and CE marking')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(tier()).toBe('Minimal risk');
    fireEvent.click(screen.getByLabelText(/It talks to people directly/));
    expect(tier()).toBe('Limited risk: transparency duties');
    expect(screen.getByText('Say it is an AI')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Deployer: you use it/));
    fireEvent.click(screen.getByLabelText(/You place a general-purpose AI model/));
    expect(screen.getByText('As the provider of a general-purpose model')).toBeTruthy();
    expect(screen.getByText('2 August 2027')).toBeTruthy(); // the dates table
  });
});
