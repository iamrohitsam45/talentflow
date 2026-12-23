import type { ExtractedResume } from '@talentflow/shared-types';

const normalize = (s: string) =>
  s.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

/**
 * The model must quote the document for every claim. A claim whose quote is not in the document,
 * or whose value is not in its own quote, is discarded. This is what stops invented qualifications.
 */
export function verifyEvidence(
  claims: ExtractedResume,
  documentText: string,
): { extracted: ExtractedResume; dropped: number } {
  const doc = normalize(documentText);
  let dropped = 0;
  const quoted = (evidence: string) => {
    const e = normalize(evidence);
    return e.length >= 2 && doc.includes(e);
  };
  const keep = <T extends { evidence: string }>(items: T[], key: (t: T) => string | undefined) =>
    items.filter((item) => {
      const value = key(item);
      const ok = quoted(item.evidence) && (!value || doc.includes(normalize(value)));
      if (!ok) dropped++;
      return ok;
    });
  const years = claims.statedExperienceYears;
  const yearsOk = !years || (quoted(years.evidence) && years.evidence.includes(String(years.years)));
  if (!yearsOk) dropped++;
  return {
    extracted: {
      skills: keep(claims.skills, (s) => s.value),
      employment: keep(claims.employment, (e) => e.company),
      education: keep(claims.education, (e) => e.institution),
      certifications: keep(claims.certifications, (c) => c.name),
      projects: keep(claims.projects, (p) => p.name),
      accomplishments: keep(claims.accomplishments, () => undefined),
      statedExperienceYears: yearsOk ? years : null,
    },
    dropped,
  };
}
