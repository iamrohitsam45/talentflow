import type { AnalysisDto, EvidenceStatus, KeywordResult } from '@talentflow/shared-types';
import { Badge, Button, Dialog, Evidence, Field, Notice, Select, Textarea, type BadgeTone } from '@talentflow/ui';
import { CircleCheck, CircleHelp, CircleMinus } from 'lucide-react';
import { useState } from 'react';

const STATUS: Record<EvidenceStatus, { label: string; tone: BadgeTone; Icon: typeof CircleCheck }> = {
  supported: { label: 'Shown in work', tone: 'good', Icon: CircleCheck },
  needs_verification: { label: 'Verify', tone: 'warn', Icon: CircleHelp },
  not_found: { label: 'Not in resume', tone: 'outline', Icon: CircleMinus },
};
export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  const { label, tone, Icon } = STATUS[status];
  return (
    <Badge tone={tone}>
      <Icon aria-hidden /> {label}
    </Badge>
  );
}
export const AiNotice = ({ audience }: { audience: 'candidate' | 'staff' }) => (
  <Notice title="How AI is used here">
    {audience === 'candidate'
      ? 'Software reads your resume to pull out skills and experience, and compares them with a job. You can correct anything it gets wrong. Names, contact details and personal characteristics are removed before AI reads the text. It never scores, ranks or rejects you: a person makes every decision.'
      : 'This comparison only shows what the resume says. A missing keyword does not mean a missing skill. Read the evidence, ask the candidate, and make the decision yourself.'}
  </Notice>
);
export const MockBadge = ({ show }: { show: boolean }) =>
  show ? (
    <Badge tone="warn" className="justify-self-start">
      Mock AI: rule-based demo output
    </Badge>
  ) : null;

function KeywordRow({ k, onOverride }: { k: KeywordResult; onOverride?: (k: KeywordResult) => void }) {
  return (
    <li className="grid gap-x-6 gap-y-2 border-b border-line px-5 py-4 last:border-0 md:grid-cols-[11rem_1fr_auto]">
      <div>
        <p className="font-semibold">{k.skill}</p>
        <div className="mt-1">
          <EvidenceBadge status={k.reviewerOverride?.evidenceStatus ?? k.evidenceStatus} />
        </div>
      </div>
      <div className="grid min-w-0 content-start gap-1.5 text-sm">
        {k.evidence.map((line) => (
          <blockquote key={line} className="leading-relaxed">
            <Evidence>{line}</Evidence>
          </blockquote>
        ))}
        <p className="text-muted">{k.explanation}</p>
        {k.reviewerOverride && (
          <p>
            <span className="font-semibold">{k.reviewerOverride.byName}</span> changed this from “
            {STATUS[k.evidenceStatus].label}”: {k.reviewerOverride.note}
          </p>
        )}
      </div>
      {onOverride && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onOverride(k)}
          aria-label={`Correct finding for ${k.skill}`}
        >
          Correct
        </Button>
      )}
    </li>
  );
}

export function AnalysisView({
  analysis: a,
  onOverride,
}: {
  analysis: AnalysisDto;
  onOverride?: (v: { skill: string; evidenceStatus: EvidenceStatus; note: string }) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState<KeywordResult | null>(null);
  const group = (r: KeywordResult['requirement']) => a.keywords.filter((k) => k.requirement === r);
  const groups = [
    { title: 'Required skills', items: group('required'), found: a.coverage.requiredFound },
    { title: 'Preferred skills', items: group('preferred'), found: a.coverage.preferredFound },
  ].filter((g) => g.items.length);
  return (
    <div>
      {groups.map((g) => (
        <section key={g.title}>
          <h3 className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-sunken px-5 py-2 text-sm font-bold">
            {g.title}
            <span className="font-sans font-normal text-muted">
              {g.found} of {g.items.length} mentioned in the resume
            </span>
          </h3>
          <ul>
            {g.items.map((k) => (
              <KeywordRow key={k.skill} k={k} onOverride={onOverride && setEditing} />
            ))}
          </ul>
        </section>
      ))}
      <section className="border-t border-line px-5 py-4 text-sm">
        <h3 className="mb-1 font-bold">Experience</h3>
        <p>{a.experience.explanation}</p>
      </section>
      {a.observations.length > 0 && (
        <section className="border-t border-line px-5 py-4 text-sm">
          <h3 className="mb-1 font-bold">Formatting</h3>
          <ul className="grid list-disc gap-1 pl-5">
            {a.observations.map((o) => (
              <li key={o.message} className={o.severity === 'warning' ? 'text-warn' : undefined}>
                {o.message}
              </li>
            ))}
          </ul>
        </section>
      )}
      {a.recommendations.length > 0 && (
        <section className="border-t border-line px-5 py-4 text-sm">
          <h3 className="mb-1 font-bold">Suggestions</h3>
          <ul className="grid list-disc gap-1 pl-5">
            {a.recommendations.map((r) => (
              <li key={r.text}>{r.text}</li>
            ))}
          </ul>
        </section>
      )}
      {editing && onOverride && <OverrideDialog k={editing} onClose={() => setEditing(null)} onSave={onOverride} />}
    </div>
  );
}
function OverrideDialog({
  k,
  onClose,
  onSave,
}: {
  k: KeywordResult;
  onClose: () => void;
  onSave: (v: { skill: string; evidenceStatus: EvidenceStatus; note: string }) => Promise<unknown>;
}) {
  const [status, setStatus] = useState<EvidenceStatus>(k.reviewerOverride?.evidenceStatus ?? 'supported');
  const [note, setNote] = useState(k.reviewerOverride?.note ?? '');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={onClose}
      size="sm"
      title={`Correct the finding for ${k.skill}`}
      description="Your name and note are shown next to the automatic finding."
      footer={
        <Button
          loading={busy}
          disabled={!note.trim()}
          onClick={async () => {
            setBusy(true);
            await onSave({ skill: k.skill, evidenceStatus: status, note }).then(onClose, () => setBusy(false));
          }}
        >
          Save correction
        </Button>
      }
    >
      <div className="grid gap-4">
        <Field label="Finding" required>
          <Select value={status} onChange={(e) => setStatus(e.target.value as EvidenceStatus)}>
            {Object.entries(STATUS).map(([v, s]) => (
              <option key={v} value={v}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Why" required hint="For example: confirmed on a call.">
          <Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
