import PDFDocument from 'pdfkit';

export interface SyntheticResume {
  name: string;
  email: string;
  headline: string;
  summary: string;
  skills: string[];
  jobs: { title: string; company: string; dates: string; bullets: string[] }[];
  education: string;
  projects: { name: string; description: string }[];
  certifications?: string[];
  extraLines?: string[];
}
/** Makes a text PDF for an invented person. Used by the seed, tests and end-to-end runs. */
export function resumePdf(r: SyntheticResume): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 54,
      info: { Title: `${r.name} (synthetic)`, Author: 'TalentFlow demo data' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    const heading = (t: string) =>
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(12).text(t).moveDown(0.2).font('Helvetica').fontSize(10);
    doc.font('Helvetica-Bold').fontSize(18).text(r.name).font('Helvetica').fontSize(10).text(r.headline).text(r.email);
    heading('Summary').text(r.summary);
    heading('Skills').text(r.skills.join(', '));
    heading('Experience');
    for (const j of r.jobs) {
      doc.font('Helvetica-Bold').text(`${j.title} | ${j.company} | ${j.dates}`).font('Helvetica');
      for (const b of j.bullets) doc.text(`- ${b}`);
      doc.moveDown(0.4);
    }
    heading('Projects');
    for (const p of r.projects) doc.text(`${p.name}: ${p.description}`);
    heading('Education').text(r.education);
    if (r.certifications?.length) {
      heading('Certifications');
      for (const c of r.certifications) doc.text(c);
    }
    for (const line of r.extraLines ?? []) doc.moveDown(0.5).text(line);
    doc
      .moveDown(2)
      .fontSize(8)
      .fillColor('#888')
      .text('Synthetic document for demonstration. This person does not exist.');
    doc.end();
  });
}
