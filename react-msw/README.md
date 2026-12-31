# OpenAPI Backend + msw React Example
[![License](http://img.shields.io/:license-mit-blue.svg)](http://anttiviljami.mit-license.org)

Example React app that mocks its API with [msw](https://mswjs.io) and
[openapi-backend](https://github.com/openapistack/openapi-backend), in tests and in the browser.

There is no backend in this project. One msw request handler passes every request to openapi-backend, which:

- responds with mocks generated from the examples and schemas in [`openapi.json`](./openapi.json)
- rejects requests that don't match `openapi.json` with a `400`
- fails handlers that respond with something `openapi.json` doesn't describe

When the API definition changes, the mocks change with it.

<img src="./screenshot.png" alt="Pet Store app running against the mock API" width="420" />

## QuickStart

Requires Node.js 22 or newer.

```
npm install
npm test    # run the tests against the mock API
npm run dev # app running at http://localhost:5173, API mocked in the browser
```

## How it works

| File | |
| --- | --- |
| [`openapi.json`](./openapi.json) | The API definition. The only description of the API in this project |
| [`src/mocks/handlers.ts`](./src/mocks/handlers.ts) | `mockApi()`, the msw request handler that passes requests to openapi-backend |
| [`src/mocks/node.ts`](./src/mocks/node.ts) | msw server for tests, started in [`vitest.setup.ts`](./vitest.setup.ts) |
| [`src/main.tsx`](./src/main.tsx) | Starts the msw service worker in development, with the same handlers |
| [`src/App.test.tsx`](./src/App.test.tsx) | Tests for the app with [Vitest](https://vitest.dev) and [Testing Library](https://testing-library.com) |
| [`src/mocks/handlers.test.ts`](./src/mocks/handlers.test.ts) | Tests for the mock API itself |

All it takes to mock the API is this handler:

```ts
http.all('/api/*', async ({ request }) => {
  const url = new URL(request.url);

  return api.handleRequest({
    method: request.method,
    path: url.pathname,
    query: url.search,
    headers: Object.fromEntries(request.headers),
    body: await request.text(),
  });
});
```

## Mocking an operation in a test

Tests replace the mock for an operation with `server.use()`. Handlers get the openapi-backend
[context](https://openapistack.co/docs/openapi-backend/api#context-object), with the parsed and validated request:

```tsx
test('shows a hint when there are no pets', async () => {
  const getPets = vi.fn(() => HttpResponse.json([]));
  server.use(mockApi({ getPets }));

  render(<App />);

  expect(await screen.findByText('No pets yet. Add the first one!')).toBeVisible();
  expect(getPets).toHaveBeenCalledOnce();
});
```

`server.resetHandlers()` in `vitest.setup.ts` removes it again after the test.

## Types

`src/openapi.d.ts` is generated from `openapi.json` with [`openapi typegen`](https://openapistack.co/docs/openapicmd/typegen):

```
npx openapicmd typegen ./openapi.json --backend > src/openapi.d.ts
```

Read more in the docs: [Testing with msw + openapi-backend mocks](https://openapistack.co/docs/examples/testing-react-with-jest-and-openapi-mocks)
