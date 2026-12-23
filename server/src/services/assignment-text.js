import { extname } from 'node:path';
import { PDFParse } from 'pdf-parse';

export async function extractAssignmentText(filename, content) {
  const extension = extname(filename).toLowerCase();
  if (extension === '.txt' || extension === '.md') return Buffer.from(content).toString('utf8').slice(0,100000);
  if (extension !== '.pdf') return '';
  const reader = new PDFParse({ data: Uint8Array.from(content) });
  try {
    const { text } = await reader.getText({ first: 20 });
    return text.slice(0,100000);
  } catch {
    return '';
  } finally {
    await reader.destroy().catch(() => {});
  }
}
