// Vercel entry (ADR-0014/0016). build.mjs bundles this file into server.mjs, which Vercel's
// Express preset detects and serves as one function. Local runs use src/main.ts (listen()).
import express from 'express';
import { createAppFromEnv } from './platform/bootstrap';

void express; // Vercel's Express detection looks for an import of 'express' in the entry file.
export default createAppFromEnv().app;
