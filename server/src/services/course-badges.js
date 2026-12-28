import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

const pageBits=131072;
const url=path=>new URL(path,config.FRONTEND_URL).href;
const issuer=()=>url('/api/v1/courses/credentials/issuer');
const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');

function key() {
  if(!config.BADGE_RSA_PRIVATE_KEY_BASE64) throw new HttpError(503,'Portable badge signing is not configured.');
  let privateKey;
  try { privateKey=createPrivateKey(Buffer.from(config.BADGE_RSA_PRIVATE_KEY_BASE64,'base64')); }
  catch { throw new HttpError(503,'The portable badge signing key is invalid.'); }
  if(privateKey.asymmetricKeyType!=='rsa' || privateKey.asymmetricKeyDetails.modulusLength<2048) {
    throw new HttpError(503,'Portable badge signing requires an RSA key of at least 2048 bits.');
  }
  return privateKey;
}

export function signCredential(claims,privateKey,kid=url('/api/v1/courses/credentials/key')) {
  const payload=`${b64({alg:'RS256',typ:'JWT',kid})}.${b64(claims)}`;
  return `${payload}.${sign('RSA-SHA256',Buffer.from(payload),privateKey).toString('base64url')}`;
}
export const badgeSigningAvailable=()=>Boolean(config.BADGE_RSA_PRIVATE_KEY_BASE64);
export function badgePublicKey(){return {...createPublicKey(key()).export({format:'jwk'}),alg:'RS256',use:'sig'};}
export function badgeIssuer(){return {id:issuer(),type:['Profile'],name:'NeuroGibs Lab',url:config.FRONTEND_URL};}

export async function downloadBadge(number,userId) {
  const [row]=await prisma.$queryRawUnsafe(
    `SELECT c.id,c.course_id,c.certificate_number,c.issued_at,c.revoked_at,c.badge_status_index::text status_index,course.title
     FROM certificates c JOIN courses course ON course.id=c.course_id
     WHERE c.certificate_number=$1 AND c.user_id=$2::uuid`,number,userId,
  );
  if(!row) throw new HttpError(404,'Certificate not found.');
  if(row.revoked_at) throw new HttpError(410,'This course certificate was revoked.');
  const index=Number(row.status_index)-1;
  if(!Number.isSafeInteger(index)||index<0) throw new HttpError(503,'Badge status is not available.');
  const statusList=url(`/api/v1/courses/credentials/status/${Math.floor(index/pageBits)}`);
  const subject=`urn:uuid:${row.id}`;
  const id=url(`/courses/certificate/${encodeURIComponent(number)}`);
  const validFrom=new Date(row.issued_at).toISOString();
  const name=`${row.title} completion`;
  return signCredential({
    '@context':['https://www.w3.org/ns/credentials/v2','https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json'],
    id,type:['VerifiableCredential','OpenBadgeCredential'],issuer:badgeIssuer(),validFrom,name,
    credentialSubject:{id:subject,type:['AchievementSubject'],achievement:{
      id:url(`/courses/${row.course_id}#achievement`),type:['Achievement'],name,description:`Completion of ${row.title}.`,
      criteria:{narrative:'Complete the course and meet its required assessment criteria.'},
    }},
    credentialStatus:{id:`${statusList}#${index%pageBits}`,type:'BitstringStatusListEntry',statusPurpose:'revocation',
      statusListIndex:String(index%pageBits),statusListCredential:statusList},
    iss:issuer(),jti:id,sub:subject,nbf:Math.floor(Date.parse(validFrom)/1000),
  },key());
}

export function encodedRevocations(indexes) {
  const bits=Buffer.alloc(pageBits/8);
  for(const index of indexes) bits[Math.floor(index/8)] |= 0x80 >> (index%8);
  return 'u'+gzipSync(bits).toString('base64url');
}

export async function badgeStatusList(page) {
  const first=page*pageBits+1;
  const [available]=await prisma.$queryRawUnsafe(
    'SELECT EXISTS(SELECT 1 FROM certificates WHERE badge_status_index BETWEEN $1::bigint AND $2::bigint) found',
    first,first+pageBits-1,
  );
  if(!available.found) throw new HttpError(404,'Credential status list not found.');
  const rows=await prisma.$queryRawUnsafe(
    `SELECT (badge_status_index-$1::bigint)::int position FROM certificates
     WHERE revoked_at IS NOT NULL AND badge_status_index BETWEEN $1::bigint AND $2::bigint`,first,first+pageBits-1,
  );
  const id=url(`/api/v1/courses/credentials/status/${page}`);
  const encodedList=encodedRevocations(rows.map(row=>row.position));
  const validFrom=new Date().toISOString();
  return signCredential({
    '@context':['https://www.w3.org/ns/credentials/v2'],
    id,type:['VerifiableCredential','BitstringStatusListCredential'],issuer:issuer(),validFrom,
    credentialSubject:{id:`${id}#list`,type:'BitstringStatusList',statusPurpose:'revocation',encodedList},
    iss:issuer(),jti:id,sub:`${id}#list`,nbf:Math.floor(Date.parse(validFrom)/1000),
  },key());
}
