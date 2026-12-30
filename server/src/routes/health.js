import { Router } from 'express';
import { config } from '../config.js';
import { pendingMigrationCount } from '../lib/migrations.js';
import { prisma } from '../lib/prisma.js';

export const healthRouter = Router();
healthRouter.get('/health', (_request, response) => response.json({ status: 'ok', version: config.APP_VERSION }));
healthRouter.get('/health/ready', async (_request, response) => {
  try {
    await prisma.$queryRawUnsafe('SELECT 1');
    const pending=await pendingMigrationCount();
    if(pending)return response.status(503).json({status:'not_ready',database:true,migrations:false,pending_migrations:pending});
    return response.json({status:'ready',database:true,migrations:true,version:config.APP_VERSION});
  } catch {
    return response.status(503).json({status:'not_ready',database:false,migrations:false});
  }
});
