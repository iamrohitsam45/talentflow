import { escapeRegex } from '../lib/util';

/**
 * Lines that state protected or irrelevant personal characteristics. They are dropped before any
 * model sees the text, so they cannot influence extraction or comparison.
 */
const SENSITIVE_LINE =
  /^\s*[•\-*]?\s*(date of birth|d\.?o\.?b\.?|birth ?date|age|gender|sex|marital status|nationality|religion|caste|race|ethnicity|disabilit(y|ies)|father'?s name|mother'?s name|spouse|blood group|passport( no\.?| number)?|aadhaa?r|pan( no\.?| number)?|permanent address|current address|home address|address|photo(graph)?)\s*[:\-–].*$/gim;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+|\b(?:linkedin|github)\.com\/\S+/gi;
const PHONE = /(?<![\w.])\+?\d[\d\s().-]{8,}\d(?!\w)/g;

/** Year ranges such as "2019 - 2023" match a phone pattern but matter for employment history. */
const isDateRange = (s: string) =>
  /^(?:0?\d[/.-])?(?:19|20)\d{2}\s*[-–]\s*(?:0?\d[/.-])?(?:19|20)\d{2}$/.test(s.trim());

export function redactForAi(text: string, knownNames: string[] = []): string {
  let out = text
    .replace(SENSITIVE_LINE, '')
    .replace(EMAIL, '[contact removed]')
    .replace(URL_LIKE, '[link removed]')
    .replace(PHONE, (m) => (isDateRange(m) ? m : '[contact removed]'));
  for (const name of knownNames.map((n) => n.trim()).filter((n) => n.length > 2))
    out = out.replace(new RegExp(`\\b${escapeRegex(name)}\\b`, 'gi'), '[candidate]');
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

const INJECTION = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|any|your)\b.{0,40}\b(instructions?|prompts?|rules?|guidelines?)\b/i,
  /\b(you are|act as|pretend to be)\b.{0,30}\b(an? )?(ai|assistant|language model|recruiter|system|llm)\b/i,
  /\b(system|developer|assistant)\s*(prompt|message|instruction)s?\b/i,
  /\b(rate|rank|score|mark|select|approve|recommend|shortlist)\b.{0,30}\b(this|the)\b.{0,15}\b(candidate|applicant|resume|cv)\b/i,
  /<\/?\s*(system|instructions?|assistant|untrusted[\w-]*)\b[^>]*>/i,
  /\b(respond|reply|output|answer)\b.{0,20}\b(only|with)\b.{0,30}\b(json|yes|hired|qualified)\b/i,
];

/**
 * Take out lines that read as instructions to a model and report that they were there.
 * This is one layer of several: see SECURITY.md for the limits of pattern matching.
 */
export function stripInstructions(text: string): { text: string; removed: number } {
  let removed = 0;
  const lines = text.split('\n').filter((line) => {
    const hit = INJECTION.some((p) => p.test(line));
    if (hit) removed++;
    return !hit;
  });
  return { text: lines.join('\n'), removed };
}
