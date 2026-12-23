import { HttpError } from '../lib/http-error.js';
import { attr, children, readZip, xmlTree } from './qti-package.js';

// Reads a cmi5 course structure (cmi5.xml, or a ZIP with cmi5.xml at its root) and returns
// its assignable units in the shape PUT /cmi5/lessons/:id accepts. Only externally hosted
// units are supported: every AU must launch from an absolute https URL, because this site
// does not serve packaged activity files.
const structureNs = 'https://w3id.org/xapi/profiles/cmi5/v1/CourseStructure.xsd';
const moveOnValues = new Set(['Completed','Passed','CompletedAndPassed','CompletedOrPassed','NotApplicable']);
const maximumUnits = 100;
const maximumBytes = 5*1024*1024;
const invalid = message => new HttpError(422,message);
const isZip = buffer => buffer.length>=4 && buffer.readUInt32LE(0)===0x04034b50;

function langText(node,name) {
  const [field]=children(node,name);
  const strings=children(field,'langstring');
  const chosen=strings.find(row=>/^en\b/i.test(attr(row,'lang')??''))??strings[0];
  return (chosen?.text??'').replace(/\s+/g,' ').trim();
}

function httpsUrl(value) {
  try {
    const url=new URL(value);
    return url.protocol==='https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function collectUnits(node,found) {
  for (const child of node.children) {
    if (child.ns!==structureNs) continue;
    if (child.name==='block') collectUnits(child,found);
    if (child.name!=='au') continue;
    if (found.length>=maximumUnits) throw invalid(`A cmi5 course can contain at most ${maximumUnits} activities.`);
    const id=attr(child,'id'),title=langText(child,'title')||id;
    const rawUrl=(children(child,'url')[0]?.text??'').trim();
    const launch=httpsUrl(rawUrl),publisher=httpsUrl(id??'');
    if (!publisher) throw invalid(`Activity "${title}" needs an https IRI as its id.`);
    if (!launch) throw invalid(`Activity "${title}" must launch from an absolute https URL. Host the activity files elsewhere and reference them by URL; uploaded activity files are not supported.`);
    const moveOn=attr(child,'moveOn')??'NotApplicable';
    if (!moveOnValues.has(moveOn)) throw invalid(`Activity "${title}" has an unsupported moveOn value.`);
    found.push({title:title.slice(0,160),launch_url:launch,publisher_id:publisher,move_on:moveOn});
  }
}

export async function parseCmi5Package(buffer) {
  if (!buffer?.length) throw invalid('Choose a cmi5.xml file or a cmi5 ZIP package.');
  if (buffer.length>maximumBytes) throw invalid('cmi5 package exceeds 5 MB.');
  let xml=buffer;
  if (isZip(buffer)) {
    let files;
    try { files=await readZip(buffer,'cmi5'); }
    catch (error) { throw error instanceof HttpError ? error : invalid('Could not read this cmi5 ZIP package.'); }
    xml=files.get('cmi5.xml');
    if (!xml) throw invalid('The package is missing cmi5.xml at its root.');
  }
  let root;
  try { root=xmlTree(xml,'cmi5'); }
  catch (error) { throw error instanceof HttpError ? error : invalid('Malformed cmi5 XML.'); }
  if (root?.name!=='courseStructure' || root.ns!==structureNs) throw invalid('Expected a cmi5 courseStructure document.');
  const [course]=children(root,'course');
  const units=[];
  collectUnits(root,units);
  if (!units.length) throw invalid('The cmi5 course has no activities.');
  return {course_title:course?langText(course,'title'):'',units};
}
