import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from './prisma.js';

const migrationsDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../migrations');

// Migrations in this project are deliberately plain DDL files. Prisma's
// PostgreSQL driver accepts one prepared statement at a time, so execute each
// statement separately while keeping the complete file atomic.
export function sqlStatements(sql) {
  const tokens = /--[^\r\n]*|\/\*[\s\S]*?\*\/|[eE]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:\"\"|[^"])*"|(\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$)|;/g;
  const statements = [];
  let start = 0;
  for (let token = tokens.exec(sql); token; token = tokens.exec(sql)) {
    const delimiter = token[1];
    if (delimiter) {
      const end = sql.indexOf(delimiter, tokens.lastIndex);
      if (end === -1) throw new Error('Unterminated dollar-quoted migration body.');
      tokens.lastIndex = end + delimiter.length;
    } else if (token[0] === ';') {
      statements.push(sql.slice(start, token.index).trim());
      start = tokens.lastIndex;
    }
  }
  statements.push(sql.slice(start).trim());
  return statements.filter(statement => statement && sqlHasContent(statement));
}

function sqlHasContent(statement) {
  return statement.replace(/^(?:\s+|--[^\r\n]*|\/\*[\s\S]*?\*\/)+/, '').length > 0;
}

export async function runSqlMigrations(){
  await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
  const files=(await readdir(migrationsDir)).filter((name)=>/^\d+.*\.sql$/.test(name)).sort();
  const applied=new Set((await prisma.$queryRawUnsafe('SELECT name FROM schema_migrations')).map((row)=>row.name));
  for(const name of files){
    if(applied.has(name))continue;
    const sql=await readFile(path.join(migrationsDir,name),'utf8');
    await prisma.$transaction(async(tx)=>{
      await tx.$queryRawUnsafe("SELECT pg_advisory_xact_lock(hashtext('gtech_sql_migrations'))");
      const exists=await tx.$queryRawUnsafe('SELECT 1 FROM schema_migrations WHERE name=$1',name);
      if(exists.length)return;
      for(const statement of sqlStatements(sql))await tx.$executeRawUnsafe(statement);
      await tx.$executeRawUnsafe('INSERT INTO schema_migrations(name) VALUES($1)',name);
    });
  }
}
