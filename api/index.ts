import type express from 'express';
import { createApp } from '../server.ts';

let appPromise: Promise<express.Express> | null = null;

function getApp(): Promise<express.Express> {
  if (!appPromise) {
    appPromise = createApp();
  }
  return appPromise;
}

export default async function handler(req: express.Request, res: express.Response): Promise<void> {
  const app = await getApp();
  app(req, res);
}
