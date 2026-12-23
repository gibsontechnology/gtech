import { describe, expect, it } from 'vitest';
import yazl from 'yazl';
import { parseCmi5Package } from '../src/services/cmi5-package.js';

const ns = 'https://w3id.org/xapi/profiles/cmi5/v1/CourseStructure.xsd';
const au = (id, url, extra = '') => `<au id="${id}" moveOn="Passed" ${extra}>
  <title><langstring lang="fr-FR">Titre</langstring><langstring lang="en-US">  Safety
   basics </langstring></title><url>${url}</url></au>`;
const structure = (body) => Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<courseStructure xmlns="${ns}"><course id="https://example.org/course"><title><langstring lang="en-US">Lab course</langstring></title></course>${body}</courseStructure>`);
async function zip(files) {
  const archive = new yazl.ZipFile();
  for (const [name, content] of Object.entries(files)) archive.addBuffer(Buffer.from(content), name);
  archive.end();
  const parts = [];
  for await (const part of archive.outputStream) parts.push(part);
  return Buffer.concat(parts);
}

describe('cmi5 package import', () => {
  it('reads externally hosted units, including ones nested in blocks, from cmi5.xml', async () => {
    const parsed = await parseCmi5Package(structure(`${au('https://example.org/au/1', 'https://lms.example.org/a1/index.html')}
      <block id="https://example.org/block"><title><langstring>Block</langstring></title>${au('https://example.org/au/2', 'https://lms.example.org/a2/')}</block>`));
    expect(parsed.course_title).toBe('Lab course');
    expect(parsed.units).toEqual([
      { title: 'Safety basics', launch_url: 'https://lms.example.org/a1/index.html', publisher_id: 'https://example.org/au/1', move_on: 'Passed' },
      expect.objectContaining({ publisher_id: 'https://example.org/au/2', launch_url: 'https://lms.example.org/a2/' }),
    ]);
  });

  it('reads cmi5.xml from the root of a ZIP package', async () => {
    const parsed = await parseCmi5Package(await zip({ 'cmi5.xml': structure(au('https://example.org/au/1', 'https://lms.example.org/a1')) }));
    expect(parsed.units).toHaveLength(1);
    await expect(parseCmi5Package(await zip({ 'course/cmi5.xml': 'x' }))).rejects.toThrow('missing cmi5.xml');
  });

  it.each([
    ['packaged (relative) launch files', au('https://example.org/au/1', 'content/index.html'), 'absolute https URL'],
    ['plain http launch URLs', au('https://example.org/au/1', 'http://lms.example.org/a1'), 'absolute https URL'],
    ['credentials in the launch URL', au('https://example.org/au/1', 'https://user:pw@lms.example.org/a1'), 'absolute https URL'],
    ['non-IRI activity ids', au('local-id', 'https://lms.example.org/a1'), 'https IRI'],
    ['unknown moveOn values', au('https://example.org/au/1', 'https://lms.example.org/a1').replace('Passed', 'Whenever'), 'moveOn'],
    ['an empty course', '', 'no activities'],
  ])('rejects %s', async (_, body, message) => {
    await expect(parseCmi5Package(structure(body))).rejects.toThrow(message);
  });

  it('rejects DTDs, other XML documents and non-XML uploads', async () => {
    await expect(parseCmi5Package(Buffer.from(`<!DOCTYPE x [<!ENTITY e "x">]><courseStructure xmlns="${ns}"/>`))).rejects.toThrow('DTD');
    await expect(parseCmi5Package(Buffer.from('<manifest/>'))).rejects.toThrow('courseStructure');
    await expect(parseCmi5Package(Buffer.from('not xml'))).rejects.toMatchObject({ status: 422 });
    await expect(parseCmi5Package(Buffer.alloc(0))).rejects.toThrow('Choose');
  });
});
