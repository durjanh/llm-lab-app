// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DocForm } from './interactive';

afterEach(cleanup);

describe('the model card form', () => {
  it('shows the Markdown with anything typed into it escaped', () => {
    const { container } = render(<DocForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Fill the worked example' }));
    const box = container.querySelector('textarea')!;
    fireEvent.change(box, { target: { value: 'a <b> & c' } });
    const md = container.querySelector('.in-md')!;
    expect(md.querySelector('b')).toBeNull();
    expect(md.textContent).toContain('a <b> & c');
  });
});
