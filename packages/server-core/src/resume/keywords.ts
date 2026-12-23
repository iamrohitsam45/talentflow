import type { ExtractedResume, FormattingObservation, KeywordResult } from '@talentflow/shared-types';
import { sectionLines, splitSections } from './sections';
import { aliasesFor, termPattern } from './skills';

export interface Criterion {
  skill: string;
  requirement: 'required' | 'preferred';
  aliases?: string[];
}
const MAX_EVIDENCE = 3;

/**
 * Deterministic comparison. The same resume and criteria always give the same result, every result
 * names the text it rests on, and nothing here ranks people against each other.
 */
export function compareKeywords(resumeText: string, criteria: Criterion[]): KeywordResult[] {
  const sections = splitSections(resumeText);
  const listed = sectionLines(sections, 'skills', 'summary', 'other');
  const demonstrated = sectionLines(sections, 'experience', 'projects', 'certifications', 'achievements', 'education');

  return criteria.map(({ skill, requirement, aliases = [] }) => {
    const variants = [...new Set([...aliases, ...aliasesFor(skill)])];
    const find = (lines: string[], term: string) => {
      const re = termPattern(term);
      return lines.filter((l) => re.test(l));
    };
    const allLines = [...demonstrated, ...listed];
    const exact = find(allLines, skill).length > 0;
    const matchedAs = exact ? skill : variants.find((v) => find(allLines, v).length > 0);
    if (!matchedAs)
      return {
        skill,
        requirement,
        match: 'missing',
        evidenceStatus: 'not_found',
        evidence: [],
        explanation: `“${skill}” and its known variants do not appear in the resume. The candidate may still have this skill.`,
        reviewerOverride: null,
      };
    const terms = [skill, ...variants];
    const proof = [...new Set(terms.flatMap((t) => find(demonstrated, t)))].slice(0, MAX_EVIDENCE);
    const mention = [...new Set(terms.flatMap((t) => find(listed, t)))].slice(0, 1);
    const wording = exact ? `“${skill}” appears` : `“${matchedAs}”, a variant of “${skill}”, appears`;
    return {
      skill,
      requirement,
      match: exact ? 'exact' : 'variant',
      ...(exact ? {} : { matchedAs }),
      evidenceStatus: proof.length ? 'supported' : 'needs_verification',
      evidence: (proof.length ? proof : mention).map((l) => l.replace(/^[•▪◦\-*–]\s+/, '').slice(0, 300)),
      explanation: proof.length
        ? `${wording} in work, project or certification text.`
        : `${wording}, but only as a listed skill. Ask the candidate for an example.`,
      reviewerOverride: null,
    };
  });
}

export function coverage(results: KeywordResult[]) {
  const count = (req: KeywordResult['requirement'], found: boolean) =>
    results.filter((r) => r.requirement === req && (!found || r.evidenceStatus !== 'not_found')).length;
  return {
    requiredFound: count('required', true),
    requiredTotal: count('required', false),
    preferredFound: count('preferred', true),
    preferredTotal: count('preferred', false),
  };
}

export function observeFormatting(text: string, pages: number | null): FormattingObservation[] {
  const out: FormattingObservation[] = [];
  const names = new Set(splitSections(text).map((s) => s.name));
  const words = text.split(/\s+/).length;
  if (words < 40)
    out.push({
      severity: 'warning',
      message: 'Very little text could be read. The file may be a scan or use images for text.',
    });
  for (const section of ['experience', 'skills', 'education'] as const)
    if (!names.has(section))
      out.push({
        severity: 'info',
        message: `No “${section}” heading was recognized. A standard heading helps software read the section.`,
      });
  if (pages && pages > 3)
    out.push({ severity: 'info', message: `The document has ${pages} pages. Two is usually enough.` });
  if (/[•▪◦]\s*\n/.test(text))
    out.push({
      severity: 'info',
      message: 'Some bullets are separated from their text, which often means a multi-column layout.',
    });
  const bullets = sectionLines(splitSections(text), 'experience', 'projects');
  if (bullets.length >= 4 && !bullets.some((b) => /\d+\s?(%|x\b|ms\b|k\b|\+|users|requests)/i.test(b)))
    out.push({ severity: 'info', message: 'No measurable results were found in experience or projects.' });
  return out;
}

/** Only durations written in the document count. Nothing is estimated from dates. */
export function statedExperience(text: string): ExtractedResume['statedExperienceYears'] {
  const re = /(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)(?:\s+of)?(?:\s+[\w-]+){0,3}\s+experience/i;
  const line = text.split('\n').find((l) => re.test(l));
  const years = line && Number(re.exec(line)![1]);
  return line && years !== undefined && years !== '' ? { years: Number(years), evidence: line.slice(0, 300) } : null;
}
