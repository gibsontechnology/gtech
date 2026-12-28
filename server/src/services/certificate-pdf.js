import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import { SignPdf } from '@signpdf/signpdf';
import { config } from '../config.js';

const safeText = value => String(value ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f]/g,' ')
  .replace(/[^\u0020-\u007e\u00a0-\u00ff]/gu,'?');

export function certificateVerificationUrl(number) {
  return new URL(`/courses/certificate/${encodeURIComponent(number)}`,config.FRONTEND_URL).href;
}

export function certificateQr(number) {
  return QRCode.toBuffer(certificateVerificationUrl(number),{ type:'png',errorCorrectionLevel:'M',margin:2,width:300 });
}

export async function renderCertificatePdf(record, options={}) {
  const bundle = options.bundle ?? (config.CERTIFICATE_P12_BASE64 ? Buffer.from(config.CERTIFICATE_P12_BASE64,'base64') : null);
  const passphrase = options.passphrase ?? config.CERTIFICATE_P12_PASSPHRASE;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([842,595]);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const dark = rgb(0.13,0.10,0.10);
  const red = rgb(0.48,0.08,0.14);
  const number = record.certificate_number;
  pdf.setTitle('NeuroGibs Lab Course Certificate ' + number);
  pdf.setAuthor('NeuroGibs Lab');
  page.drawRectangle({x:24,y:24,width:794,height:547,borderColor:red,borderWidth:2});
  function center(text,y,size,font=normal,color=dark) {
    const value=safeText(text).slice(0,220);
    const width=font.widthOfTextAtSize(value,size);
    const scaled=width>710 ? size*710/width : size;
    page.drawText(value,{x:(842-font.widthOfTextAtSize(value,scaled))/2,y,size:scaled,font,color});
  }
  center('NEUROGIBS LAB',488,19,bold,red);
  center('Certificate of Completion',421,38,bold);
  center(record.recipient_name || 'Course Graduate',336,32,bold);
  center('Completed the course',290,15);
  center(record.course_title,244,24,bold);
  center(`Issued ${new Date(record.issued_at).toISOString().slice(0,10)}  |  ${number}`,193,14);
  const qr = await pdf.embedPng(await certificateQr(number));
  page.drawImage(qr,{x:370,y:62,width:102,height:102});
  center(bundle ? 'Scan to verify this digitally signed certificate' : 'Scan to verify this certificate',42,11);
  if (bundle) pdflibAddPlaceholder({
    pdfDoc:pdf,pdfPage:page,reason:'NeuroGibs Lab course completion',name:'NeuroGibs Lab',location:'Liberia',
    contactInfo:config.FRONTEND_URL,signatureLength:16384,
  });
  const bytes = Buffer.from(await pdf.save({useObjectStreams:false}));
  if (!bundle) return { bytes, signed:false };
  const signed = await new SignPdf().sign(bytes,new P12Signer(bundle,{passphrase}));
  return {bytes:signed,signed:true};
}
