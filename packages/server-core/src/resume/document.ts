import mammoth from 'mammoth';
import { PermanentJobError } from '../lib/errors';
import { withTimeout } from '../lib/util';

export const PDF_MIME = 'application/pdf';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const ALLOWED_MIME = [PDF_MIME, DOCX_MIME] as const;
const MAX_PAGES = 30;
const MAX_TEXT = 150_000;
const MAX_UNZIPPED = 60 * 1024 * 1024;

/** Identify a file from its bytes. The browser-supplied MIME type and extension are never trusted alone. */
export function detectMime(file: Buffer): (typeof ALLOWED_MIME)[number] | null {
  if (file.subarray(0, 1024).includes('%PDF-')) return PDF_MIME;
  if (
    file.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) &&
    file.includes('[Content_Types].xml') &&
    file.includes('word/document.xml')
  )
    return DOCX_MIME;
  return null;
}

/** Adds up the sizes declared in the ZIP directory, so a zip bomb is refused before it is opened. */
export function unzippedSize(file: Buffer): number {
  const entry = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  let total = 0;
  for (let at = file.indexOf(entry); at !== -1 && at + 28 <= file.length; at = file.indexOf(entry, at + 4))
    total += file.readUInt32LE(at + 24);
  return total;
}

export async function extractText(file: Buffer): Promise<{ text: string; pages: number | null }> {
  const mime = detectMime(file);
  if (!mime) throw new PermanentJobError('This file is not a readable PDF or DOCX document');
  let raw: string;
  let pages: number | null = null;
  try {
    if (mime === PDF_MIME) {
      const { extractText: readPdf, getDocumentProxy } = await import('unpdf');
      const pdf = await withTimeout(getDocumentProxy(new Uint8Array(file)), 20_000, 'Opening PDF');
      pages = pdf.numPages;
      if (pages > MAX_PAGES) throw new PermanentJobError(`Resumes can have at most ${MAX_PAGES} pages`);
      raw = (await withTimeout(readPdf(pdf, { mergePages: false }), 30_000, 'Reading PDF')).text.join('\n');
    } else {
      if (unzippedSize(file) > MAX_UNZIPPED) throw new PermanentJobError('This document expands to an unsafe size');
      raw = (await withTimeout(mammoth.extractRawText({ buffer: file }), 30_000, 'Reading DOCX')).value;
    }
  } catch (e) {
    if (e instanceof PermanentJobError) throw e;
    throw new PermanentJobError('The document could not be read. It may be corrupt or password-protected');
  }
  return { text: cleanText(raw), pages };
}

/** Remove control, zero-width and bidirectional characters, which are used to hide text from people. */
export const cleanText = (raw: string): string =>
  raw
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\r?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
