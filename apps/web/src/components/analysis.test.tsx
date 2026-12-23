import type { AnalysisDto } from '@talentflow/shared-types';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AnalysisView } from './analysis';

const analysis = {
  keywords: [
    {
      skill: 'React',
      requirement: 'required',
      match: 'exact',
      evidenceStatus: 'supported',
      evidence: ['Built dashboards in React'],
      explanation: 'Appears in work text.',
    },
    {
      skill: 'Kafka',
      requirement: 'required',
      match: 'missing',
      evidenceStatus: 'not_found',
      evidence: [],
      explanation: 'Not in the resume.',
      reviewerOverride: { evidenceStatus: 'supported', note: 'Confirmed on a call', byName: 'Rae', at: '' },
    },
  ],
  coverage: { requiredFound: 1, requiredTotal: 2, preferredFound: 0, preferredTotal: 0 },
  experience: { requiredMin: 3, stated: null, explanation: 'No total is stated.' },
  observations: [],
  recommendations: [],
} as unknown as AnalysisDto;

describe('AnalysisView', () => {
  it('quotes evidence, credits corrections and shows no score', () => {
    const { container } = render(<AnalysisView analysis={analysis} />);
    expect(screen.getByText('Built dashboards in React').tagName).toBe('MARK');
    expect(screen.getByText('1 of 2 mentioned in the resume')).toBeInTheDocument();
    expect(screen.getByText('Rae')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/%|score|rank/i);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('sends a correction with a reason', async () => {
    const save = vi.fn(async () => {});
    render(<AnalysisView analysis={analysis} onOverride={save} />);
    await userEvent.click(screen.getByRole('button', { name: 'Correct finding for React' }));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.selectOptions(dialog.getByLabelText('Finding'), 'needs_verification');
    await userEvent.type(dialog.getByLabelText('Why'), 'Old project');
    await userEvent.click(dialog.getByRole('button', { name: 'Save correction' }));
    expect(save).toHaveBeenCalledWith({ skill: 'React', evidenceStatus: 'needs_verification', note: 'Old project' });
  });
});
