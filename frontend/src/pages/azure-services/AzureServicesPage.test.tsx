// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import AzureServicesPage from './AzureServicesPage';

afterEach(cleanup);

const section = (id: string) => within(document.getElementById(id)!);
const status = (id: string) => section(id).getAllByRole('status');

describe('the Azure services page', () => {
  it('Key Vault: who can read, and rotation under each strategy', () => {
    render(<AzureServicesPage />);
    const kv = section('key-vault');
    expect(kv.getAllByText('yes')).toHaveLength(2);
    fireEvent.change(kv.getByLabelText(/permission model/), { target: { value: 'Azure RBAC' } });
    expect(kv.getAllByText('yes')).toHaveLength(1);
    expect(status('key-vault')[0].textContent).toContain('55 of 60 requests failed');
    fireEvent.change(kv.getByRole('slider'), { target: { value: '50' } });
    expect(status('key-vault')[0].textContent).toContain('10 of 60');
    fireEvent.change(kv.getByLabelText(/The app/), { target: { value: 'refresh when rejected' } });
    expect(status('key-vault')[0].textContent).toMatch(/^0 of 60 .*read the newest version/);
    fireEvent.change(kv.getByLabelText(/The app/), { target: { value: 'two keys' } });
    expect(status('key-vault')[0].textContent).toContain('only then is it revoked');
    expect(kv.getAllByRole('listitem', { hidden: true }).length).toBeGreaterThanOrEqual(60);
  });

  it('App Configuration: selectors, references, and a live change that waits for the sentinel', () => {
    render(<AzureServicesPage />);
    const ac = section('app-configuration');
    expect(ac.getByText('small')).toBeTruthy();
    fireEvent.change(ac.getByLabelText(/Load with/), { target: { value: 'dev, then no label' } });
    expect(ac.getByText('large')).toBeTruthy();
    fireEvent.click(ac.getByLabelText(/may read the vault/));
    expect(ac.getByText(/load\(\) fails.*The app does not start\./)).toBeTruthy();
    expect(ac.queryByText('large')).toBeNull(); // nothing is loaded
    const log = () => [...ac.getByRole('list', { name: 'What the app did' }).children].map((li) => li.textContent);
    expect(log()[0]).toMatch(/Change something/);
    fireEvent.click(ac.getByRole('button', { name: 'Set the model to small' }));
    fireEvent.click(ac.getByRole('button', { name: 'Wait 30 seconds' }));
    fireEvent.click(ac.getByRole('button', { name: 'Send a request' }));
    expect(log().at(-1)).toContain('unchanged, nothing reloaded. Model large');
    fireEvent.click(ac.getByRole('button', { name: 'Bump the sentinel' }));
    fireEvent.click(ac.getByRole('button', { name: 'Turn the reranker on' }));
    fireEvent.click(ac.getByRole('button', { name: 'Wait 30 seconds' }));
    fireEvent.click(ac.getByRole('button', { name: 'Send a request' }));
    expect(log().at(-1)).toMatch(/60s: request: sentinel changed.*feature flags reloaded. Model small, reranker on/);
    fireEvent.click(ac.getByRole('button', { name: 'Turn the reranker off' }));
    expect(log().at(-1)).toContain('Reranker flag turned off');
  });

  it('Redis: stale answers until a bump or a short TTL, and a full cache refusing writes', () => {
    render(<AzureServicesPage />);
    const r = section('redis');
    expect(status('redis')[0].textContent).toMatch(/gave the old policy, the last at 23:50/);
    fireEvent.click(r.getByLabelText(/bumps the policy version/));
    expect(status('redis')[0].textContent).toContain('No answer gave the old policy');
    fireEvent.change(r.getByLabelText(/Answers kept for/), { target: { value: '1' } });
    expect(status('redis')[1].textContent).toContain('140 writes refused');
    fireEvent.click(r.getByLabelText(/one-hour TTL/));
    expect(status('redis')[1].textContent).toContain('0 writes refused');
  });

  it('Cosmos DB: the partition key, projection, indexing and consistency', () => {
    render(<AzureServicesPage />);
    const c = section('cosmos');
    expect(c.getByText(/all 4 partitions/)).toBeTruthy();
    expect(c.getByText(/one hot partition/)).toBeTruthy();
    const query = () => c.getByText(/for one customer/).closest('li')!.textContent!;
    fireEvent.change(c.getByLabelText('Partition key'), { target: { value: '/customerId' } });
    expect(query()).toMatch(/one partition\.?$/);
    const before = query();
    fireEvent.click(c.getByLabelText(/only the fields needed/));
    expect(query()).not.toBe(before);
    expect(c.getByLabelText('Indexed paths').closest('li')!.textContent).toContain('costs 13.99 RU');
    fireEvent.change(c.getByLabelText('Indexed paths'), { target: { value: '3' } });
    expect(c.getByLabelText('Indexed paths').closest('li')!.textContent).toContain('costs 7.19 RU');
    expect(status('cosmos')[0].textContent).toContain('Refused (BadRequest)');
    fireEvent.change(c.getByLabelText(/client asks for/), { target: { value: 'Eventual' } });
    expect(status('cosmos')[0].textContent).toBe('Allowed.');
    fireEvent.change(c.getByLabelText(/account’s consistency/), { target: { value: 'Strong' } });
    fireEvent.change(c.getByLabelText(/client asks for/), { target: { value: 'Strong' } });
    expect(status('cosmos')[0].textContent).toContain('costs twice');
  });

  it('Service Bus: lost locks, renewal, idempotence and a poison message', () => {
    render(<AzureServicesPage />);
    const sb = section('service-bus');
    const tiles = () => status('service-bus')[0].textContent;
    expect(tiles()).toContain('6 done twice');
    expect(sb.getAllByText(/lock ran out/).length).toBeGreaterThan(0);
    fireEvent.click(sb.getByLabelText(/Idempotent handler/));
    expect(tiles()).toContain('0 done twice');
    fireEvent.click(sb.getByLabelText(/Renew the lock/));
    expect(tiles()).toContain('12 completed');
    expect(sb.getByText('Every message was completed once.')).toBeTruthy();
    fireEvent.click(sb.getByLabelText(/always fails/));
    expect(tiles()).toContain('1 dead-lettered');
    fireEvent.change(sb.getByLabelText(/^Lock/), { target: { value: '300' } });
    fireEvent.change(sb.getByLabelText(/slow model call takes/), { target: { value: '120' } });
    expect(tiles()).toContain('11 completed');
    expect(screen.getAllByText('Copy')).toHaveLength(5);
  });
});
