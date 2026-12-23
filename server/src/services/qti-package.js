import { randomUUID } from 'node:crypto';
import { SaxesParser } from 'saxes';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { qtiChoiceItem, qtiItemNamespace, qtiTemplateBase } from './quiz-qti.js';

const manifestNs = 'http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p1';
const resourceType = 'imsqti_item_xmlv3p0';
const maximumItems = 100;
const zipLimit = 5*1024*1024;
const validEntry = name => /^[A-Za-z0-9][A-Za-z0-9_./-]{0,180}$/.test(name) &&
  name.split('/').every(part=>part && part!=='.' && part!=='..');
const invalid = message => new HttpError(422,message);

export function xmlTree(bytes,label='QTI') {
  let root;
  const stack=[];
  const parser=new SaxesParser({xmlns:true});
  parser.on('doctype',()=>{throw invalid(`${label} XML cannot contain a DTD.`);});
  parser.on('error',()=>{throw invalid(`Malformed ${label} XML.`);});
  parser.on('opentag',tag=>{
    if (stack.length >= 32) throw invalid(`${label} XML is too deeply nested.`);
    const node={name:tag.local,ns:tag.uri,attributes:tag.attributes,children:[],text:''};
    if (stack.length) stack.at(-1).children.push(node);
    else root=node;
    stack.push(node);
  });
  parser.on('text',value=>{if(stack.length) stack.at(-1).text+=value;});
  parser.on('cdata',value=>{if(stack.length) stack.at(-1).text+=value;});
  parser.on('closetag',()=>stack.pop());
  parser.write(new TextDecoder('utf8',{fatal:true}).decode(bytes)).close();
  return root;
}
export const attr = (node,name) => node?.attributes[name]?.value;
export const children = (node,name) => node?.children.filter(child=>child.name===name && child.ns===node.ns) ?? [];
const single = (node,name) => {
  const matches=children(node,name);
  if(matches.length!==1) throw invalid(`Expected one ${name} element.`);
  return matches[0];
};

const numeric = value => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value ?? '') ? Number(value) : NaN;
const close = (left, right) => Number.isFinite(left) && Math.abs(left - right) <= 1e-10;

function exactChildren(node, ...names) {
  if (node.children.length !== names.length ||
      names.some((name,index) => node.children[index].name !== name || node.children[index].ns !== node.ns)) {
    throw invalid('This QTI item uses unsupported scoring rules.');
  }
  return node.children;
}

function assignedScore(assignment) {
  const [value] = exactChildren(assignment,'qti-base-value');
  exactChildren(value);
  if (attr(assignment,'identifier') !== 'SCORE' || attr(value,'base-type') !== 'float') {
    throw invalid('Expected a literal numeric SCORE assignment.');
  }
  return numeric(value.text.trim());
}

function readScoring(response, processing, identifiers, indexes, mode) {
  const template = attr(processing,'template');
  const normalized = template?.startsWith(qtiTemplateBase)
    ? template.slice(qtiTemplateBase.length).replace(/\.xml$/,'') : null;
  if (normalized === 'map_response') {
    const [,mapping] = exactChildren(response,'qti-correct-response','qti-mapping');
    exactChildren(processing);
    const maximum = numeric(attr(mapping,'upper-bound'));
    if (mode !== 'multiple' || !Number.isInteger(maximum) || maximum < 1 || maximum > 100 ||
        numeric(attr(mapping,'lower-bound')) !== 0) throw invalid('Unsupported QTI partial-credit bounds.');
    const unit = maximum / indexes.length;
    const defaultValue = numeric(attr(mapping,'default-value'));
    const entries = children(mapping,'qti-map-entry');
    if (entries.length !== mapping.children.length) throw invalid('Invalid QTI partial-credit mapping.');
    const weights = new Map();
    for (const entry of entries) {
      exactChildren(entry);
      const key = attr(entry,'map-key');
      if (!identifiers.includes(key) || weights.has(key) || attr(entry,'case-sensitive') === 'false') {
        throw invalid('Invalid QTI partial-credit mapping.');
      }
      weights.set(key,numeric(attr(entry,'mapped-value')));
    }
    if (identifiers.some((key,index) => !close(weights.get(key) ?? defaultValue,indexes.includes(index) ? unit : -unit))) {
      throw invalid('This partial-credit mapping differs from the scoring supported by G-Tech.');
    }
    return { max_points:maximum,partial_credit:true };
  }

  exactChildren(response,'qti-correct-response');
  if (normalized === 'match_correct') {
    exactChildren(processing);
    return { max_points:1,partial_credit:false };
  }
  if (template) throw invalid('The QTI scoring template is unsupported.');
  const [condition] = exactChildren(processing,'qti-response-condition');
  const [whenCorrect, otherwise] = exactChildren(condition,'qti-response-if','qti-response-else');
  const [match, assignment] = exactChildren(whenCorrect,'qti-match','qti-set-outcome-value');
  const [variable,correct] = exactChildren(match,'qti-variable','qti-correct');
  const [zero] = exactChildren(otherwise,'qti-set-outcome-value');
  exactChildren(variable);
  exactChildren(correct);
  const points = assignedScore(assignment);
  if (attr(variable,'identifier') !== 'RESPONSE' || attr(correct,'identifier') !== 'RESPONSE' ||
      assignedScore(zero) !== 0 || !Number.isInteger(points) || points < 1 || points > 100) {
    throw invalid('Unsupported weighted exact-match scoring.');
  }
  return { max_points:points,partial_credit:false };
}

export function parseChoiceQti(bytes) {
  const root=xmlTree(bytes);
  if(root?.name!=='qti-assessment-item' || root.ns!==qtiItemNamespace) throw invalid('Expected a QTI 3 assessment item.');
  if(attr(root,'adaptive')==='true') throw invalid('Adaptive items cannot be imported.');
  const body=single(root,'qti-item-body');
  const choice=single(body,'qti-choice-interaction');
  const response=single(root,'qti-response-declaration');
  const key=single(response,'qti-correct-response');
  const processing=single(root,'qti-response-processing');
  if(body.children.length!==1 || attr(choice,'shuffle')==='true' || attr(response,'base-type')!=='identifier' ||
    attr(choice,'response-identifier')!=='RESPONSE' || attr(response,'identifier')!=='RESPONSE') {
    throw invalid('Only plain choice items with a single RESPONSE are supported.');
  }
  const mode=attr(response,'cardinality');
  if(!['single','multiple'].includes(mode) || ![undefined,'0'].includes(attr(choice,'min-choices')) ||
    (mode==='multiple' && ![undefined,'0'].includes(attr(choice,'max-choices'))) ||
    (mode==='single' && ![undefined,'1'].includes(attr(choice,'max-choices')))) {
    throw invalid('This response cardinality is unsupported.');
  }
  const prompt=single(choice,'qti-prompt');
  const options=children(choice,'qti-simple-choice');
  const identifiers=options.map(item=>attr(item,'identifier'));
  const values=children(key,'qti-value');
  const indexes=values.map(item=>identifiers.indexOf(item.text.trim()));
  if (!prompt.text.trim() || prompt.text.length>5000 || options.length<2 || options.length>50 ||
      [prompt,...options].some(node=>node.children.length || !node.text.trim() || node.text.length>5000) ||
      choice.children.length!==options.length+1 || new Set(identifiers).size!==options.length || identifiers.includes(undefined) ||
      !indexes.length || indexes.includes(-1) || new Set(indexes).size!==indexes.length || (mode==='single' && indexes.length!==1) ||
      values.length!==key.children.length || values.some(value=>value.children.length)) {
    throw invalid('Unsupported or incomplete question in QTI package.');
  }
  const scoring = readScoring(response,processing,identifiers,indexes,mode);
  return {question_text:prompt.text.trim(),options:options.map(node=>node.text.trim()),
    correct_answer_index:indexes[0],correct_answer_indices:mode==='multiple'?indexes:null,is_multi_select:mode==='multiple',...scoring};
}

export async function readZip(buffer,label='QTI') {
  const zip=await new Promise((resolve,reject)=>yauzl.fromBuffer(buffer,{lazyEntries:true,strictFileNames:true},(error,archive)=>error?reject(error):resolve(archive)));
  const files=new Map();
  let size=0,entries=0;
  try {
    for (;;) {
      const entry=await new Promise((resolve,reject)=>{
        function clean(){zip.off('error',failed);zip.off('entry',opened);zip.off('end',ended);}
        function opened(value){clean();resolve(value);}
        function ended(){clean();resolve(null);}
        function failed(cause){clean();reject(cause);}
        zip.once('error',failed);zip.once('entry',opened);zip.once('end',ended);zip.readEntry();
      });
      if(!entry) return files;
      entries++;
      if(entries>250 || (size+=entry.uncompressedSize)>zipLimit) throw invalid(`${label} package exceeds import limits.`);
      if(entry.fileName.endsWith('/')) continue;
      if(!validEntry(entry.fileName) || files.has(entry.fileName)) throw invalid(`${label} package has an invalid file path.`);
      const stream=await new Promise((resolve,reject)=>zip.openReadStream(entry,(error,value)=>error?reject(error):resolve(value)));
      const parts=[];
      for await (const part of stream) parts.push(part);
      files.set(entry.fileName,Buffer.concat(parts));
    }
  } finally {zip.close();}
}

export async function parseChoicePackage(buffer) {
  if(buffer.length>zipLimit) throw invalid('QTI package exceeds 5 MB.');
  try {
    const files=await readZip(buffer);
    const manifest=files.get('imsmanifest.xml');
    if(!manifest) throw invalid('The package is missing imsmanifest.xml.');
    const root=xmlTree(manifest);
    if(root?.name!=='manifest'||root.ns!==manifestNs) throw invalid('Expected a QTI 3 content package.');
    const resources=children(single(root,'resources'),'resource');
    if(!resources.length || resources.length>maximumItems || resources.some(row=>attr(row,'type')!==resourceType)) {
      throw invalid('Use a QTI 3 package containing only 1–100 choice items.');
    }
    const paths=resources.map(row=>attr(row,'href'));
    if(new Set(paths).size!==paths.length || paths.some(name=>!name || !files.has(name))) throw invalid('A package item is missing or duplicated.');
    return paths.map(name=>parseChoiceQti(files.get(name)));
  } catch(error) {
    if(error instanceof HttpError) throw error;
    throw invalid('Could not read this QTI ZIP package.');
  }
}

export function createChoicePackage(items) {
  if(!items.length || items.length>maximumItems) throw invalid('Export requires 1–100 supported questions.');
  const zip=new yazl.ZipFile();
  const resources=items.map((row,index)=>{
    const filename=`items/item-${index+1}.xml`;
    zip.addBuffer(Buffer.from(qtiChoiceItem(row)),filename);
    return `<resource identifier="item-${index+1}" type="${resourceType}" href="${filename}"><file href="${filename}"/></resource>`;
  });
  const manifest=`<?xml version="1.0" encoding="UTF-8"?>
    <manifest xmlns="${manifestNs}" identifier="gtech-choice-package">
      <metadata><schema>QTI Package</schema><schemaversion>3.0.0</schemaversion></metadata>
      <organizations/><resources>${resources.join('')}</resources>
    </manifest>`;
  zip.addBuffer(Buffer.from(manifest),'imsmanifest.xml');
  return new Promise((resolve,reject)=>{
    const buffers=[];
    zip.outputStream.on('data',part=>buffers.push(part));
    zip.outputStream.on('error',reject);
    zip.outputStream.on('end',()=>resolve(Buffer.concat(buffers)));
    zip.end();
  });
}

export async function importChoicePackage(quizId,buffer) {
  const items=await parseChoicePackage(buffer);
  return prisma.$transaction(async tx=>{
    const [quiz]=await tx.$queryRawUnsafe(
      "SELECT id FROM assessments WHERE id=$1::uuid AND assessment_type='quiz' FOR UPDATE",quizId,
    );
    if(!quiz) throw new HttpError(404,'Quiz not found.');
    const [bank]=await tx.$queryRawUnsafe(
      'SELECT count(*)::int count,COALESCE(max(order_index),-1)::int last FROM quiz_questions WHERE assessment_id=$1::uuid',quizId,
    );
    if(bank.count+items.length>500) throw invalid('A quiz bank may contain at most 500 items after import.');
    const rows=items.map((item,index)=>({...item,id:randomUUID(),order_index:bank.last+index+1}));
    await tx.$executeRawUnsafe(
      `INSERT INTO quiz_questions(id,assessment_id,question_text,options,correct_answer_index,correct_answer_indices,is_multi_select,order_index,max_points,partial_credit,created_at)
       SELECT id,$1::uuid,question_text,options,correct_answer_index,correct_answer_indices,is_multi_select,order_index,max_points,partial_credit,NOW()
       FROM jsonb_to_recordset($2::jsonb) AS q(id uuid,question_text text,options jsonb,correct_answer_index int,
       correct_answer_indices jsonb,is_multi_select bool,order_index int,max_points int,partial_credit bool)`,quizId,JSON.stringify(rows),
    );
    return rows.length;
  });
}
