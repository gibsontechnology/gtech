import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import yazl from 'yazl';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { courseOfflineNotes } from './course-offline.js';

export const maximumLessonFile=12*1024*1024;
const maximumDownload=48*1024*1024;
const allowedTypes={
  '.pdf':['application/pdf'],'.mp3':['audio/mpeg'],'.m4a':['audio/mp4','audio/x-m4a'],
  '.mp4':['video/mp4'],'.webm':['video/webm'],'.png':['image/png'],'.jpg':['image/jpeg'],'.jpeg':['image/jpeg'],
  '.txt':['text/plain'],'.vtt':['text/vtt','text/plain'],
};

export function listOfflineFiles(lessonId) {
  return prisma.$queryRawUnsafe(
    'SELECT id,filename,size_bytes,created_at FROM lesson_offline_files WHERE lesson_id=$1::uuid ORDER BY created_at,id',lessonId,
  );
}

export function storeOfflineFile(lessonId,file) {
  const extension=extname(file?.originalname ?? '').toLowerCase();
  if(!file?.buffer.length || file.buffer.length>maximumLessonFile || !allowedTypes[extension]?.includes(file.mimetype)) {
    throw new HttpError(422,'Upload an allowed video, audio, image, PDF or text file up to 12 MB.');
  }
  const filename=file.originalname.replace(/[^A-Za-z0-9._ -]/g,'_').slice(-160).replace(/^\.+/,'') || 'attachment';
  return prisma.$transaction(async tx=>{
    await tx.$queryRawUnsafe('SELECT id FROM lessons WHERE id=$1::uuid FOR UPDATE',lessonId);
    const [row]=await tx.$queryRawUnsafe(
      `INSERT INTO lesson_offline_files(id,lesson_id,filename,size_bytes,content)
       SELECT $1::uuid,$2::uuid,$3,$4,decode($5,'base64')
       WHERE (SELECT count(*) FROM lesson_offline_files WHERE lesson_id=$2::uuid)<10
       RETURNING id,filename,size_bytes,created_at`,randomUUID(),lessonId,filename,file.buffer.length,file.buffer.toString('base64'),
    );
    if(!row) throw new HttpError(409,'A lesson can have at most ten offline attachments.');
    return row;
  });
}

export function deleteOfflineFile(lessonId,id) {
  return prisma.$executeRawUnsafe('DELETE FROM lesson_offline_files WHERE lesson_id=$1::uuid AND id=$2::uuid',lessonId,id);
}

export async function createOfflineMedia(courseId,userId) {
  const notes=await courseOfflineNotes(courseId,userId);
  const rows=await prisma.$queryRawUnsafe(
    `WITH files AS (
       SELECT f.id,f.filename,f.size_bytes,SUM(f.size_bytes) OVER () total,count(*) OVER () files FROM lesson_offline_files f
       JOIN lessons l ON l.id=f.lesson_id JOIN course_sections s ON s.id=l.section_id
       JOIN courses c ON c.id=s.course_id AND c.is_published AND c.offline_notes_enabled
       JOIN enrollments e ON e.course_id=c.id AND e.user_id=$2::uuid AND e.status IN ('active','completed')
       WHERE c.id=$1::uuid AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
       AND NOW()>=e.enrolled_at+COALESCE(l.available_after_days,0)*INTERVAL '1 day'
     ) SELECT files.id,files.filename,files.files,files.total,
       CASE WHEN files.total<=$3 AND files.files<=200 THEN f.content END content
       FROM files JOIN lesson_offline_files f ON f.id=files.id ORDER BY files.id LIMIT 201`,courseId,userId,maximumDownload,
  );
  if(rows[0] && (Number(rows[0].total)>maximumDownload||Number(rows[0].files)>200)) {
    throw new HttpError(413,'Offline media exceed 48 MB or 200 files for this course.');
  }
  const zip=new yazl.ZipFile();
  zip.addBuffer(Buffer.from(notes),'lesson-notes.txt');
  rows.forEach((row,index)=>zip.addBuffer(Buffer.from(row.content),`media/${index+1}-${row.filename}`,{compress:false}));
  return zip;
}
