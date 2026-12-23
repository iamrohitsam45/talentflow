import { zodResolver } from '@hookform/resolvers/zod';
import {
  AVAILABILITY_LABELS,
  EMPLOYMENT_LABELS,
  EMPLOYMENT_TYPES,
  WORK_MODEL_LABELS,
  WORK_MODELS,
  type CandidateProfileDto,
} from '@talentflow/shared-types';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Field,
  Input,
  Select,
  TagInput,
  Textarea,
  toast,
} from '@talentflow/ui';
import { candidateProfileSchema, type CandidateProfileForm } from '@talentflow/validation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Controller, useFieldArray, useForm, type Control } from 'react-hook-form';
import { PageHeader, QueryView } from '@/components/common';
import { api, errorMessage } from '@/lib/api';

export function ProfilePage() {
  const q = useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<CandidateProfileDto>('/candidates/me'),
    staleTime: Infinity,
  });
  return <QueryView query={q}>{(p) => <ProfileForm key={p.id} profile={p} />}</QueryView>;
}
const toForm = (p: CandidateProfileDto): CandidateProfileForm => ({
  fullName: p.fullName,
  phone: p.phone ?? '',
  location: p.location ?? '',
  headline: p.headline ?? '',
  summary: p.summary ?? '',
  skills: p.skills,
  yearsExperience: p.yearsExperience,
  experience: p.experience,
  education: p.education,
  certifications: p.certifications,
  projects: p.projects,
  portfolioUrl: p.portfolioUrl ?? '',
  githubUrl: p.githubUrl ?? '',
  linkedinUrl: p.linkedinUrl ?? '',
  availability: p.availability,
  preferences: p.preferences,
});
function Repeater({
  title,
  name,
  control,
  blank,
  addLabel,
  children,
}: {
  title: string;
  name: 'experience' | 'education' | 'projects' | 'certifications';
  control: Control<CandidateProfileForm>;
  blank: object;
  addLabel: string;
  children: (i: number) => ReactNode;
}) {
  const { fields, append, remove } = useFieldArray({ control, name });
  return (
    <Card>
      <CardHeader
        title={title}
        action={
          <Button variant="secondary" size="sm" onClick={() => append(blank as never)}>
            <Plus aria-hidden /> {addLabel}
          </Button>
        }
      />
      {fields.length === 0 && <CardBody className="text-sm text-muted">Nothing added yet.</CardBody>}
      {fields.map((f, i) => (
        <fieldset key={f.id} className="border-t border-line px-5 py-5">
          <legend className="sr-only">
            {title} {i + 1}
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">{children(i)}</div>
          <Button variant="ghost" size="sm" className="mt-3 -ml-3 text-bad" onClick={() => remove(i)}>
            <Trash2 aria-hidden /> Remove
          </Button>
        </fieldset>
      ))}
    </Card>
  );
}
function ProfileForm({ profile }: { profile: CandidateProfileDto }) {
  const client = useQueryClient();
  const form = useForm<CandidateProfileForm>({
    resolver: zodResolver(candidateProfileSchema) as never,
    defaultValues: toForm(profile),
  });
  const { register, control, formState } = form;
  const { errors, isDirty } = formState;
  const save = useMutation({
    mutationFn: (v: CandidateProfileForm) => api.put<CandidateProfileDto>('/candidates/me', v),
    onSuccess: (p) => {
      client.setQueryData(['profile'], p);
      form.reset(toForm(p));
      toast.success('Profile saved');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(
        (v) => save.mutate(v),
        () => toast.error('Some fields need attention'),
      )}
    >
      <PageHeader
        title="Profile"
        description="Employers see this when you apply. Later edits do not change applications you already sent."
        actions={
          <Button type="submit" loading={save.isPending} disabled={!isDirty}>
            Save profile
          </Button>
        }
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader title="About you" />
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" required error={errors.fullName?.message}>
              <Input autoComplete="name" {...register('fullName')} />
            </Field>
            <Field label="Headline" error={errors.headline?.message}>
              <Input placeholder="Full stack engineer" {...register('headline')} />
            </Field>
            <Field label="Email" required hint="Change this in account settings.">
              <Input value={profile.email} readOnly disabled />
            </Field>
            <Field label="Phone" error={errors.phone?.message}>
              <Input type="tel" autoComplete="tel" {...register('phone')} />
            </Field>
            <Field label="Location" error={errors.location?.message}>
              <Input autoComplete="address-level2" {...register('location')} />
            </Field>
            <Field label="Years of experience" required error={errors.yearsExperience?.message}>
              <Input type="number" min={0} max={60} step="0.5" {...register('yearsExperience')} />
            </Field>
            <Field label="Professional summary" className="sm:col-span-2" error={errors.summary?.message}>
              <Textarea rows={4} {...register('summary')} />
            </Field>
            <Controller
              control={control}
              name="skills"
              render={({ field }) => (
                <Field
                  label="Technical skills"
                  className="sm:col-span-2"
                  hint="Press Enter after each one."
                  error={errors.skills?.message}
                >
                  <TagInput value={field.value} onChange={field.onChange} placeholder="React" />
                </Field>
              )}
            />
          </CardBody>
        </Card>
        <Repeater
          title="Work experience"
          name="experience"
          control={control}
          addLabel="Add job"
          blank={{ title: '', company: '', startDate: '', endDate: '', description: '' }}
        >
          {(i) => (
            <>
              <Field label="Title" required error={errors.experience?.[i]?.title?.message}>
                <Input {...register(`experience.${i}.title`)} />
              </Field>
              <Field label="Company" required error={errors.experience?.[i]?.company?.message}>
                <Input {...register(`experience.${i}.company`)} />
              </Field>
              <Field label="Start">
                <Input placeholder="Jan 2022" {...register(`experience.${i}.startDate`)} />
              </Field>
              <Field label="End">
                <Input placeholder="Present" {...register(`experience.${i}.endDate`)} />
              </Field>
              <Field
                label="What you did"
                className="sm:col-span-2"
                error={errors.experience?.[i]?.description?.message}
              >
                <Textarea {...register(`experience.${i}.description`)} />
              </Field>
            </>
          )}
        </Repeater>
        <Repeater
          title="Education"
          name="education"
          control={control}
          addLabel="Add education"
          blank={{ institution: '', degree: '', field: '', endYear: '' }}
        >
          {(i) => (
            <>
              <Field label="Institution" required error={errors.education?.[i]?.institution?.message}>
                <Input {...register(`education.${i}.institution`)} />
              </Field>
              <Field label="Degree">
                <Input {...register(`education.${i}.degree`)} />
              </Field>
              <Field label="Field of study">
                <Input {...register(`education.${i}.field`)} />
              </Field>
              <Field label="Year finished">
                <Input inputMode="numeric" {...register(`education.${i}.endYear`)} />
              </Field>
            </>
          )}
        </Repeater>
        <Repeater
          title="Projects"
          name="projects"
          control={control}
          addLabel="Add project"
          blank={{ name: '', description: '', url: '' }}
        >
          {(i) => (
            <>
              <Field label="Name" required error={errors.projects?.[i]?.name?.message}>
                <Input {...register(`projects.${i}.name`)} />
              </Field>
              <Field label="Link" error={errors.projects?.[i]?.url?.message}>
                <Input type="url" placeholder="https://" {...register(`projects.${i}.url`)} />
              </Field>
              <Field label="Description" className="sm:col-span-2">
                <Textarea {...register(`projects.${i}.description`)} />
              </Field>
            </>
          )}
        </Repeater>
        <Repeater
          title="Certifications"
          name="certifications"
          control={control}
          addLabel="Add certification"
          blank={{ name: '', issuer: '' }}
        >
          {(i) => (
            <>
              <Field label="Name" required error={errors.certifications?.[i]?.name?.message}>
                <Input {...register(`certifications.${i}.name`)} />
              </Field>
              <Field label="Issuer">
                <Input {...register(`certifications.${i}.issuer`)} />
              </Field>
            </>
          )}
        </Repeater>
        <Card>
          <CardHeader title="Links" />
          <CardBody className="grid gap-4 sm:grid-cols-3">
            <Field label="GitHub" error={errors.githubUrl?.message}>
              <Input type="url" placeholder="https://github.com/you" {...register('githubUrl')} />
            </Field>
            <Field label="LinkedIn" error={errors.linkedinUrl?.message}>
              <Input type="url" placeholder="https://linkedin.com/in/you" {...register('linkedinUrl')} />
            </Field>
            <Field label="Portfolio" error={errors.portfolioUrl?.message}>
              <Input type="url" placeholder="https://" {...register('portfolioUrl')} />
            </Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Job preferences" />
          <CardBody className="grid gap-5 sm:grid-cols-2">
            <Field label="Availability" required>
              <Select {...register('availability')}>
                {Object.entries(AVAILABILITY_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Controller
              control={control}
              name="preferences.titles"
              render={({ field }) => (
                <Field label="Job titles">
                  <TagInput value={field.value} onChange={field.onChange} />
                </Field>
              )}
            />
            <Controller
              control={control}
              name="preferences.locations"
              render={({ field }) => (
                <Field label="Locations">
                  <TagInput value={field.value} onChange={field.onChange} />
                </Field>
              )}
            />
            <div className="grid grid-cols-2 gap-4">
              <Controller
                control={control}
                name="preferences.employmentTypes"
                render={({ field }) => (
                  <fieldset className="grid content-start gap-2">
                    <legend className="mb-2 text-sm font-semibold">Employment type</legend>
                    {EMPLOYMENT_TYPES.map((t) => (
                      <Checkbox
                        key={t}
                        label={EMPLOYMENT_LABELS[t]}
                        checked={field.value.includes(t)}
                        onCheckedChange={(on) =>
                          field.onChange(on ? [...field.value, t] : field.value.filter((x) => x !== t))
                        }
                      />
                    ))}
                  </fieldset>
                )}
              />
              <Controller
                control={control}
                name="preferences.workModels"
                render={({ field }) => (
                  <fieldset className="grid content-start gap-2">
                    <legend className="mb-2 text-sm font-semibold">Work model</legend>
                    {WORK_MODELS.map((t) => (
                      <Checkbox
                        key={t}
                        label={WORK_MODEL_LABELS[t]}
                        checked={field.value.includes(t)}
                        onCheckedChange={(on) =>
                          field.onChange(on ? [...field.value, t] : field.value.filter((x) => x !== t))
                        }
                      />
                    ))}
                  </fieldset>
                )}
              />
            </div>
          </CardBody>
        </Card>
      </div>
    </form>
  );
}
