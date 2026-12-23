export type SectionName =
  'summary' | 'skills' | 'experience' | 'education' | 'projects' | 'certifications' | 'achievements' | 'other';

const HEADINGS: [SectionName, RegExp][] = [
  ['summary', /^(professional |career |executive )?(summary|profile|objective|about( me)?)$/i],
  [
    'skills',
    /^(technical |core |key |professional )?(skills?|competenc(y|ies)|technologies|tech(nical)? stack|tools)( (&|and) \w+)?$/i,
  ],
  ['experience', /^(work |professional |relevant |employment )?(experience|history|employment)$/i],
  ['education', /^(education|academic (background|qualifications?|details)|qualifications?)$/i],
  ['projects', /^(personal |key |selected |relevant |academic )?projects?$/i],
  [
    'certifications',
    /^(certifications?|licen[cs]es?( (&|and) certifications?)?|courses?( (&|and) certifications?)?)$/i,
  ],
  ['achievements', /^(achievements?|accomplishments?|awards?( (&|and) \w+)?|honou?rs)$/i],
];

export interface Section {
  name: SectionName;
  lines: string[];
}
export function splitSections(text: string): Section[] {
  const sections: Section[] = [{ name: 'other', lines: [] }];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const label = line.replace(/[:\-–—_|]+$/, '').trim();
    const heading = label.length <= 40 ? HEADINGS.find(([, re]) => re.test(label)) : undefined;
    if (heading) sections.push({ name: heading[0], lines: [] });
    else sections.at(-1)!.lines.push(line);
  }
  return sections;
}
export const sectionLines = (sections: Section[], ...names: SectionName[]): string[] =>
  sections.filter((s) => names.includes(s.name)).flatMap((s) => s.lines);
