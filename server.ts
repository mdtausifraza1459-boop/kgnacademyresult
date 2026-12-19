import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { isSupabaseConfigured } from './src/server/supabase.ts';
import { ensureSupabaseSeeded } from './src/server/seed-supabase.ts';
import { authRouter } from './src/server/routes/auth.ts';
import { adminPeopleRouter } from './src/server/routes/admin-people.ts';
import { adminExamsRouter } from './src/server/routes/admin-exams.ts';
import { studentRouter, teacherRouter } from './src/server/routes/portals.ts';
import { adminAttendanceRouter, teacherAttendanceRouter } from './src/server/routes/attendance.ts';

export async function createApp(): Promise<express.Express> {
  if (isSupabaseConfigured()) {
    try {
      await ensureSupabaseSeeded();
    } catch (err) {
      console.error('Supabase initial seed check deferred:', err);
    }
  }

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers (preserve iframe embedding in AI Studio — no X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Safe JSON body limit to accommodate 2 MB base64-encoded image uploads (~2.8 MB text)
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Mount API routes
  app.use('/api', authRouter);
  app.use('/api/admin', adminPeopleRouter);
  app.use('/api/admin', adminExamsRouter);
  app.use('/api/admin/attendance', adminAttendanceRouter);
  app.use('/api/teacher', teacherRouter);
  app.use('/api/teacher/attendance', teacherAttendanceRouter);
  app.use('/api/student', studentRouter);

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Malformed JSON or payload size error handler
  app.use(
    (
      err: { status?: number; type?: string; message?: string },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err && (err.type === 'entity.too.large' || err.status === 413)) {
        res.status(413).json({ error: 'Uploaded payload is too large. Keep images under 2 MB.' });
        return;
      }
      if (err && (err.type === 'entity.parse.failed' || err.status === 400)) {
        res.status(400).json({ error: 'Invalid JSON request payload.' });
        return;
      }
      next(err);
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  const isVercel = Boolean(process.env.VERCEL);
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd && !isVercel) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (!isVercel && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

if (!process.env.VERCEL) {
  createApp()
    .then((app) => {
      const port = Number(process.env.PORT) || 3000;
      app.listen(port, '0.0.0.0', () => {
        console.log(`BERMA server listening on http://0.0.0.0:${port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start BERMA server:', err);
      process.exit(1);
    });
}
