import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, ConfirmDialog, Field, Input, TagInput } from './index';

describe('Field', () => {
  it('connects label, hint and error to the control', () => {
    render(
      <Field label="Email" required hint="Work address" error="Enter an email">
        <Input />
      </Field>,
    );
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAccessibleDescription('Work address Enter an email');
    expect(input).toBeInvalid();
  });
});
describe('TagInput', () => {
  it('adds, ignores repeats and removes with the keyboard', async () => {
    const Demo = () => {
      const [v, set] = useState<string[]>([]);
      return <TagInput value={v} onChange={set} id="t" placeholder="Skill" />;
    };
    render(<Demo />);
    const input = screen.getByPlaceholderText('Skill');
    await userEvent.type(input, 'React{Enter}react{Enter}Node,');
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Remove React',
      'Remove Node',
    ]);
    await userEvent.type(input, '{Backspace}');
    expect(screen.queryByLabelText('Remove Node')).toBeNull();
  });
});
describe('ConfirmDialog', () => {
  it('waits for a reason before allowing the action', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Reject?"
        description="x"
        confirmLabel="Reject candidate"
        reasonLabel="Reason"
        onConfirm={onConfirm}
      />,
    );
    const button = screen.getByRole('button', { name: 'Reject candidate' });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Reason'), ' Needs SQL ');
    await userEvent.click(button);
    expect(onConfirm).toHaveBeenCalledWith('Needs SQL');
  });
});
describe('Button', () => {
  it('blocks repeat clicks while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });
});
