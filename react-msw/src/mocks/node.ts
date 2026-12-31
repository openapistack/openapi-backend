import { setupServer } from 'msw/node';
import { handlers } from './handlers';

/** Intercepts requests in Node.js. Started for tests in vitest.setup.ts */
export const server = setupServer(...handlers);
