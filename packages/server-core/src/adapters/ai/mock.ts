import { statedExperience } from '../../resume/keywords';
import { sectionLines, splitSections } from '../../resume/sections';
import { KNOWN_SKILLS, termPattern } from '../../resume/skills';
import type { AiProvider, AiRequest, AiResult } from './types';

const DATES =
  /((?:[A-Z][a-z]{2,8}\.? )?(?:19|20)\d{2})\s*(?:-|–|—|to)\s*((?:[A-Z][a-z]{2,8}\.? )?(?:19|20)\d{2}|present|current|now)/i;
const isBullet = (l: string) => /^[•▪◦\-*–]\s*/.test(l);
const unbullet = (l: string) => l.replace(/^[•▪◦\-*–]\s*/, '');

/**
 * Rule-based stand-in used when no AI credentials are configured. It makes no network calls and its
 * output is labelled as mock everywhere it is shown. It reads conventional resume layouts only.
 */
export class MockAiProvider implements AiProvider {
  readonly name = 'mock';
  readonly model = 'rule-based-mock';
  /** Tests queue raw replies here to simulate bad output, invented claims or outages. */
  readonly scripted: (unknown | Error)[] = [];
  lastRequest: AiRequest | null = null;

  async complete(r: AiRequest): Promise<AiResult> {
    this.lastRequest = r;
    if (this.scripted.length) {
      const next = this.scripted.shift();
      if (next instanceof Error) throw next;
      return { json: next, inputTokens: 0, outputTokens: 0 };
    }
    const json = { extract_resume: extractResume, extract_criteria: extractCriteria, recommend }[r.operation](
      r.document,
    );
    return { json, inputTokens: 0, outputTokens: 0 };
  }
}

function extractResume(text: string) {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const sections = splitSections(text);
  const skills = KNOWN_SKILLS.flatMap((skill) => {
    const re = termPattern(skill);
    const line = lines.find((l) => re.test(l));
    return line ? [{ value: re.exec(line)![0], evidence: line.slice(0, 300) }] : [];
  });
  const employment: Record<string, string | undefined>[] = [];
  for (const line of sectionLines(sections, 'experience')) {
    const dates = DATES.exec(line);
    const head = line.replace(DATES, '').replace(/[()|,\s-]+$/, '');
    const parts = head
      .split(/\s+(?:at|@)\s+|\s*[|,–—]\s*|\s+-\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (!isBullet(line) && dates && parts.length >= 2)
      employment.push({
        title: parts[0],
        company: parts[1],
        startDate: dates[1],
        endDate: dates[2],
        description: '',
        evidence: line.slice(0, 500),
      });
    else if (employment.length) {
      const job = employment.at(-1)!;
      job.description = `${job.description ? `${job.description}\n` : ''}${unbullet(line)}`.slice(0, 2500);
    }
  }
  const education = sectionLines(sections, 'education').flatMap((line) => {
    const parts = line
      .split(/\s*[|,–—]\s*|\s+-\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const institution = parts.find((p) => /university|institute|college|school|academy/i.test(p));
    if (!institution) return [];
    const degree = parts.find((p) => p !== institution && /[a-z]{2}/i.test(p));
    return [
      {
        institution,
        degree: degree ?? '',
        field: '',
        endYear: /(19|20)\d{2}(?!.*(19|20)\d{2})/.exec(line)?.[0] ?? '',
        evidence: line.slice(0, 500),
      },
    ];
  });
  const projects: Record<string, string>[] = [];
  for (const line of sectionLines(sections, 'projects')) {
    if (!isBullet(line) || !projects.length) {
      const [name = line, ...rest] = unbullet(line).split(/\s*[:–—|]\s*|\s+-\s+/);
      projects.push({
        name: name.slice(0, 120),
        description: rest.join(' - ').slice(0, 1500),
        url: '',
        evidence: line.slice(0, 500),
      });
    } else {
      const p = projects.at(-1)!;
      p.description = `${p.description ? `${p.description}\n` : ''}${unbullet(line)}`.slice(0, 1500);
    }
  }
  return {
    skills,
    employment,
    education,
    projects,
    certifications: sectionLines(sections, 'certifications').map((l) => {
      const [name = l, issuer = ''] = unbullet(l).split(/\s*[|,–—]\s*|\s+-\s+/);
      return { name: name.slice(0, 160), issuer: issuer.slice(0, 120), evidence: l.slice(0, 500) };
    }),
    accomplishments: sectionLines(sections, 'experience', 'projects', 'achievements')
      .filter((l) => /\d+\s?(%|x\b|ms\b|k\b|\+|users|requests)/i.test(l))
      .slice(0, 10)
      .map((l) => ({ value: unbullet(l).slice(0, 480), evidence: l.slice(0, 480) })),
    statedExperienceYears: statedExperience(text),
  };
}

function extractCriteria(text: string) {
  return {
    criteria: KNOWN_SKILLS.flatMap((skill) => {
      const re = termPattern(skill);
      const line = text.split('\n').find((l) => re.test(l));
      if (!line) return [];
      const preferred = /\b(nice to have|preferred|bonus|plus|good to have|desirable)\b/i.test(line);
      return [{ skill, requirement: preferred ? 'preferred' : 'required', evidence: line.trim().slice(0, 300) }];
    }),
  };
}

function recommend(document: string) {
  const facts = JSON.parse(document) as {
    keywords: { skill: string; evidenceStatus: string }[];
    observations: string[];
  };
  const listedOnly = facts.keywords.filter((k) => k.evidenceStatus === 'needs_verification').slice(0, 4);
  const missing = facts.keywords.filter((k) => k.evidenceStatus === 'not_found').slice(0, 4);
  return {
    recommendations: [
      ...listedOnly.map((k) => ({
        text: `You list ${k.skill} but do not show it in use. If you have used it, add one line saying where and what for.`,
        basis: k.skill,
      })),
      ...missing.map((k) => ({
        text: `The job asks for ${k.skill}, which your resume does not mention. Add it only if you have real experience with it.`,
        basis: k.skill,
      })),
      ...facts.observations.slice(0, 2).map((o) => ({ text: `Formatting: ${o}`, basis: o })),
    ],
  };
}
