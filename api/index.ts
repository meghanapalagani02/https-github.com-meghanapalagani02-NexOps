import express from 'express';
import { apiCorsMiddleware } from '../server/cors.ts';
import { apiRouter } from '../server/routes.ts';
import { createOAuthCallbackRouter } from '../server/oauth.ts';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use('/auth/callback', createOAuthCallbackRouter());
app.use('/api', apiCorsMiddleware);
app.use('/api', apiRouter);

// Return JSON for unknown API paths rather than HTML
app.use((_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

export default app;
