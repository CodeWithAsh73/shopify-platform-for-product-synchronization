import express, { type Express } from 'express';
import { readServerConfig } from '@relay/config';
import { createDatabase } from '@relay/database';
import { createApp } from './application.js';

const app: Express = express();
app.use(createApp(readServerConfig(), createDatabase(), undefined, createDatabase('dispatch')));

export default app;
