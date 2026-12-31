import { http, HttpResponse } from 'msw/http';
import OpenAPIBackend, { type Context, type Document } from 'openapi-backend';
import definition from '../../openapi.json';
import type { OperationContext, Operations } from '../openapi';

/** Handlers for the operations in openapi.json. They get the openapi-backend context and return a Response. */
export type OperationHandlers = {
  [OperationId in keyof Operations]?: (c: OperationContext<OperationId>) => Response | Promise<Response>;
};

/**
 * Mocks the whole API with one msw request handler.
 *
 * openapi-backend routes and validates every request the way openapi.json describes it. Operations without a handler
 * respond with a mock generated from the examples and schemas in openapi.json.
 */
export function mockApi(handlers: OperationHandlers = {}) {
  const api = new OpenAPIBackend({
    definition: definition as Document,
    apiRoot: '/api',
    strict: true,
    handlers: {
      ...handlers,

      // no handler for the operation: mock the response from openapi.json
      notImplemented: (c) => {
        const { status, mock } = c.api.mockResponseForOperation(c.operation.operationId!);
        return status === 204 ? new HttpResponse(null, { status }) : HttpResponse.json(mock, { status });
      },

      // the request doesn't match openapi.json
      validationFail: (c) =>
        HttpResponse.json({ message: describe(c.validation.errors), errors: c.validation.errors }, { status: 400 }),

      // no operation for the path
      notFound: () => HttpResponse.json({ message: 'Not found' }, { status: 404 }),

      // responses have to match openapi.json too, so mocks can't drift away from the API
      postResponseHandler: async (c) => {
        const response: Response = c.response;
        if (c.operation) {
          const body = await response.clone().json().catch(() => null);
          const { errors } = c.api.validateResponse(body, c.operation, response.status);
          if (errors?.length) {
            throw new Error(`The mock for ${c.operation.operationId} doesn't match openapi.json: ${describe(errors)}`);
          }
        }
        return response;
      },
    },
  });

  return http.all('/api/*', async ({ request }) => {
    const url = new URL(request.url);

    return api.handleRequest({
      method: request.method,
      path: url.pathname,
      query: url.search,
      headers: Object.fromEntries(request.headers),
      body: await request.text(),
    });
  });
}

/** Describes validation errors in a sentence, like "name must NOT have fewer than 1 characters" */
const describe = (errors: Context['validation']['errors']) =>
  (errors ?? []).map((error) => `${error.instancePath.split('/').pop()} ${error.message}`.trim()).join(', ');

export const handlers = [
  mockApi({
    // respond with the pet that was sent, instead of the example in openapi.json
    createPet: (c) => HttpResponse.json({ id: 3, ...c.request.requestBody }, { status: 201 }),
  }),
];
