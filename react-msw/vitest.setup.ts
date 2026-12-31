import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './src/mocks/node';

// fail tests that call something the API definition doesn't cover
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));

afterEach(() => {
  cleanup();
  // remove the handlers tests added with server.use()
  server.resetHandlers();
});

afterAll(() => server.close());
