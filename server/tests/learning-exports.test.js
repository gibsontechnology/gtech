import { describe, expect, it } from 'vitest';
import forge from 'node-forge';
import { PDFDocument } from 'pdf-lib';
import { gunzipSync } from 'node:zlib';
import { renderCertificatePdf } from '../src/services/certificate-pdf.js';
import { createChoicePackage, parseChoicePackage, parseChoiceQti } from '../src/services/qti-package.js';
import { extractAssignmentText } from '../src/services/assignment-text.js';
import { storePaymentMethods } from '../src/services/store-currency.js';
import { sqlStatements } from '../src/lib/migrations.js';
import { encodedRevocations } from '../src/services/course-badges.js';
import { subscriptionPayment } from '../src/services/course-subscriptions.js';
import { qtiChoiceItem } from '../src/services/quiz-qti.js';
import { gradeQuiz } from '../src/services/quiz-grading.js';

const certificate={certificate_number:'GTECH-2026-EXAMPLE',recipient_name:'Example Learner',
  course_title:'Software Fundamentals',issued_at:'2026-12-16'};
const choice={id:'example',question_text:'Match A & B',options:['A','B','C'],
  is_multi_select:true,correct_answer_indices:[0,1],max_points:1};

describe('portable course documents',()=>{
  it('generates a readable certificate and extracts its text without a signing key',async()=>{
    const {bytes,signed}=await renderCertificatePdf(certificate,{bundle:null});
    expect(signed).toBe(false);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(await extractAssignmentText('certificate.pdf',bytes)).toContain(certificate.course_title);
  });

  it('adds a detached CMS signature and covers the full PDF over two byte ranges',async()=>{
    const keys=forge.pki.rsa.generateKeyPair({bits:2048});
    const crt=forge.pki.createCertificate();
    crt.publicKey=keys.publicKey;crt.serialNumber='01';
    crt.validity.notBefore=new Date('2026-01-01');crt.validity.notAfter=new Date('2030-01-01');
    crt.setSubject([{name:'commonName',value:'NeuroGibs Lab synthetic test'}]);
    crt.setIssuer(crt.subject.attributes);
    crt.sign(keys.privateKey,forge.md.sha256.create());
    const bundle=forge.pkcs12.toPkcs12Asn1(keys.privateKey,[crt],'test',{algorithm:'3des'});
    const {bytes,signed}=await renderCertificatePdf(certificate,{
      bundle:Buffer.from(forge.asn1.toDer(bundle).getBytes(),'binary'),passphrase:'test',
    });
    expect(signed).toBe(true);
    const range=bytes.toString('latin1').match(/\/ByteRange\s*\[\s*0\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
    expect(range).not.toBeNull();
    expect(Number(range[2])+Number(range[3])).toBe(bytes.length);
    expect(bytes.toString('latin1')).toContain('/adbe.pkcs7.detached');
  });

  it('round-trips a QTI package and rejects DTDs and malformed ZIPs',async()=>{
    const archive=await createChoicePackage([choice]);
    expect(await parseChoicePackage(archive)).toEqual([expect.objectContaining({
      question_text:choice.question_text,correct_answer_indices:[0,1],options:choice.options,
    })]);
    expect(()=>parseChoiceQti(Buffer.from('<!DOCTYPE item><item/>'))).toThrow('DTD');
    await expect(parseChoicePackage(Buffer.from('broken'))).rejects.toMatchObject({status:422});
  });

  it('preserves item weights and partial credit through a QTI package',async()=>{
    const weighted={...choice,max_points:7};
    const partial={...choice,max_points:5,partial_credit:true};
    const [first,second]=await parseChoicePackage(await createChoicePackage([weighted,partial]));
    expect(first).toMatchObject({max_points:7,partial_credit:false});
    expect(second).toMatchObject({max_points:5,partial_credit:true});
    const selections=[[],[0],[0,1],[0,2],[0,1,2],[2]];
    for(const answer of selections) {
      expect(gradeQuiz([second],[answer],70).items[0].earned_points)
        .toBe(gradeQuiz([partial],[answer],70).items[0].earned_points);
    }
    const changed = qtiChoiceItem(partial).replace('default-value="-2.5"','default-value="0"');
    expect(()=>parseChoiceQti(Buffer.from(changed))).toThrow('differs from the scoring');
  });
});

it('routes Liberian-dollar checkout only to methods eligible for that currency',()=>{
  expect(storePaymentMethods('LRD','LRD')).toEqual({stripe:true,paypal:false,momo:true});
  expect(storePaymentMethods('LRD','EUR')).toEqual({stripe:true,paypal:false,momo:false});
});

it('preserves PostgreSQL procedure blocks and quoted semicolons when applying migrations',()=>{
  expect(sqlStatements("DO $body$ BEGIN PERFORM 'a;b'; END $body$; -- note; \nSELECT 1; -- trailing")).toEqual([
    "DO $body$ BEGIN PERFORM 'a;b'; END $body$",
    "-- note; \nSELECT 1",
  ]);
});

it('encodes the first and last revocations in the required bit positions',()=>{
  const [prefix, ...body]=encodedRevocations([0, 131071]);
  const bytes=gunzipSync(Buffer.from(body.join(''),'base64url'));
  expect(prefix).toBe('u');
  expect(bytes.length).toBe(16384);
  expect(bytes[0]).toBe(0x80);
  expect(bytes.at(-1)).toBe(1);
});

it('grants a subscription period only from verified monthly terms and a paid invoice',()=>{
  const local={amount_cents:500,currency:'USD'};
  const line={amount:500,quantity:1,currency:'usd',pricing:{price_details:{price:'price_one'}},
    parent:{subscription_item_details:{subscription_item:'si_one',proration:false}},
    period:{start:1797000000,end:1800000000}};
  const remote={status:'active',items:{data:[{id:'si_one',quantity:1,current_period_end:1803000000,
    price:{id:'price_one',unit_amount:500,currency:'usd',recurring:{interval:'month'}}}]},
  latest_invoice:{status:'paid',amount_paid:500,currency:'usd',lines:{data:[line]}}};
  expect(subscriptionPayment(remote,local)).toEqual(new Date(1800000000000));
  expect(subscriptionPayment({...remote,latest_invoice:{...remote.latest_invoice,amount_paid:400}},local)).toBeNull();
  const unrelated={...line,parent:{subscription_item_details:{subscription_item:'si_other',proration:false}}};
  expect(subscriptionPayment({...remote,latest_invoice:{...remote.latest_invoice,lines:{data:[unrelated]}}},local)).toBeNull();
  expect(()=>subscriptionPayment(remote,{...local,currency:'EUR'})).toThrow('could not be verified');
});
