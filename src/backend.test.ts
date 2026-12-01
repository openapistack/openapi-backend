/* eslint-disable @typescript-eslint/no-explicit-any */

import * as path from 'path';
import { OpenAPIBackend, Context } from './backend';
import type { Request } from './router';
import { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';

const testsDir = path.join(__dirname, '..', '__tests__');
const examplePetAPIJSON = path.join(testsDir, 'resources', 'example-pet-api.openapi.json');
const examplePetAPIYAML = path.join(testsDir, 'resources', 'example-pet-api.openapi.yml');

const responses: OpenAPIV3.ResponsesObject & OpenAPIV3_1.ResponsesObject = {
  200: { description: 'ok' },
};

const meta = {
  openapi: '3.1.0',
  info: {
    title: 'api',
    version: '1.0.0',
  },
};

const pathId: OpenAPIV3_1.ParameterObject = {
  name: 'id',
  in: 'path',
  required: true,
  schema: {
    type: 'integer',
  },
};

describe('OpenAPIBackend', () => {
  const definition: OpenAPIV3_1.Document = {
    ...meta,
    paths: {
      '/pets': {
        get: {
          operationId: 'getPets',
          responses,
        },
        post: {
          operationId: 'createPet',
          responses,
        },
      },
      '/pets/{id}': {
        get: {
          operationId: 'getPetById',
          responses,
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: {
                type: 'string',
              },
            },
            {
              name: 'breed',
              in: 'query',
              schema: {
                type: 'string',
              },
            },
            {
              name: 'age',
              in: 'query',
              schema: {
                type: 'integer',
              },
            },
          ],
        },
        put: {
          operationId: 'replacePetById',
          responses,
        },
        patch: {
          operationId: 'updatePetById',
          responses,
        },
        delete: {
          operationId: 'deletePetById',
          responses,
        },
        parameters: [pathId],
      },
      '/pets/{id}/owner': {
        get: {
          operationId: 'getOwnerByPetId',
          responses,
        },
        parameters: [pathId],
      },
      '/pets/meta': {
        get: {
          operationId: 'getPetsMeta',
          responses,
        },
      },
    },
    components: {
      securitySchemes: {
        basicAuth: {
          type: 'http',
          scheme: 'basic',
        },
      },
    },
    security: [
      {
        basicAuth: [],
      },
    ],
  };

  test('can be initalised with a valid OpenAPI document as JS Object', async () => {
    // @TODO: read a complex document with as many features as possible here
    const api = new OpenAPIBackend({ definition, strict: true });
    await api.init();
    expect(api.initialized).toEqual(true);
    expect(api.router.getOperations()).toHaveLength(8);
  });

  test('can be initalised using a valid YAML file', async () => {
    // @TODO: read a complex document with as many features as possible here
    const api = new OpenAPIBackend({ definition: examplePetAPIYAML, strict: true });
    await api.init();
    expect(api.initialized).toEqual(true);
    expect(api.router.getOperations()).toHaveLength(8);
  });

  test('can be initalised using a valid JSON file', async () => {
    // @TODO: read a complex document with as many features as possible here
    const api = new OpenAPIBackend({ definition: examplePetAPIJSON, strict: true });
    await api.init();
    expect(api.initialized).toEqual(true);
    expect(api.router.getOperations()).toHaveLength(8);
  });

  test('exposes deprecated initalized alias for backwards compatibility', async () => {
    const api = new OpenAPIBackend({ definition, strict: true });
    expect(api.initalized).toBeFalsy();
    await api.init();
    expect(api.initalized).toEqual(true);
  });

  test('throws an error when initalised with an invalid document in strict mode', async () => {
    const invalid: any = { invalid: 'not openapi' };
    const api = new OpenAPIBackend({ definition: invalid, strict: true });
    await expect(api.init()).rejects.toThrowError();
  });

  test('emits a warning when initalised with an invalid OpenAPI document not in strict mode', async () => {
    const invalid: any = { invalid: 'not openapi' };
    const warn = console.warn;
    console.warn = jest.fn();
    const api = new OpenAPIBackend({ definition: invalid, strict: false });
    await api.init();
    expect(console.warn).toBeCalledTimes(1);
    console.warn = warn; // reset console.warn
    expect(api.router.getOperations()).toHaveLength(0);
  });

  test('copies objects passed to constructor', async () => {
    // Create an OpenAPIBackend and pass handlers and securityHandlers which must not be mutated.
    // This avoids overwriting shared default handlers if creating multiple instances of OpenAPIBackend.
    const handlers = Object.freeze({}) as any;
    const securityHandlers = Object.freeze({}) as any;
    const dummyHandler = jest.fn();

    const api = new OpenAPIBackend({ definition, handlers, securityHandlers });
    await api.init();

    // Verify that passed handlers object is not mutated (even though using Object.freeze already verifies this)
    api.registerHandler('getPets', dummyHandler);
    expect(api.handlers['getPets']).toBeDefined();
    expect(handlers['getPets']).toBeUndefined();

    // Verify that passed securityHandlers object is not mutated (even though using Object.freeze already verifies this)
    api.registerSecurityHandler('basicAuth', dummyHandler);
    expect(api.securityHandlers['basicAuth']).toBeDefined();
    expect(securityHandlers['basicAuth']).toBeUndefined();
  });

  describe('.register', () => {
    const api = new OpenAPIBackend({ definition });
    beforeAll(() => api.init());

    const dummyHandler = jest.fn();

    test('registers a single handler with .registerHandler', async () => {
      api.registerHandler('getPets', dummyHandler);
      expect(api.handlers['getPets']).toBe(dummyHandler);
    });

    test('registers a single handler with .register', async () => {
      api.register('getPets', dummyHandler);
      expect(api.handlers['getPets']).toBe(dummyHandler);
    });

    test('emits a warning when registering a handler for unknown operationId not in strict mode', async () => {
      api.strict = false;
      const warn = console.warn;
      console.warn = jest.fn();
      api.register('getHumans', dummyHandler);
      expect(console.warn).toBeCalledTimes(1);
      expect(api.handlers['getHumans']).toBe(dummyHandler);
      console.warn = warn; // reset console.warn
    });

    test('refuses to register a handler for unknown operationId when in strict mode', async () => {
      api.strict = true;
      expect(() => api.register('getAliens', dummyHandler)).toThrowError();
      expect(api.handlers['getAliens']).not.toBe(dummyHandler);
    });

    test('registers multiple handlers with .register', async () => {
      api.register({
        getPetById: dummyHandler,
        createPet: dummyHandler,
        notFound: dummyHandler,
        methodNotAllowed: dummyHandler,
      });
      expect(api.handlers['getPetById']).toBe(dummyHandler);
      expect(api.handlers['createPet']).toBe(dummyHandler);
      expect(api.handlers['notFound']).toBe(dummyHandler);
      expect(api.handlers['methodNotAllowed']).toBe(dummyHandler);
    });
  });

  describe('.registerSecurityHandler', () => {
    const api = new OpenAPIBackend({ definition });
    beforeAll(() => api.init());

    const dummyHandler = jest.fn();

    test('registers a single handler with .registerSecurityHandler', async () => {
      api.registerSecurityHandler('basicAuth', dummyHandler);
      expect(api.securityHandlers['basicAuth']).toBe(dummyHandler);
    });

    test('refuses to register a handler for an unknown security scheme in strict mode', async () => {
      api.strict = true;
      expect(() => api.registerSecurityHandler('unknown', dummyHandler)).toThrowError();
      expect(api.securityHandlers['unknown']).not.toBe(dummyHandler);
    });
  });

  describe('.handleRequest', () => {
    describe('routing', () => {
      test('handles GET /pets request with getPets handler', async () => {
        const api = new OpenAPIBackend({ definition });
        const dummyHandler = jest.fn(() => 'dummyResponse');
        api.register('getPets', dummyHandler);
        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };

        const res = await api.handleRequest(request);
        expect(dummyHandler).toBeCalledTimes(1);
        expect(res).toBe('dummyResponse');
      });

      test('handles GET /unknown request with notFound handler', async () => {
        const api = new OpenAPIBackend({ definition });
        const dummyHandler = jest.fn(() => 'dummyResponse');
        api.register('notFound', dummyHandler);
        await api.init();

        const request = {
          method: 'get',
          path: '/unknown',
          headers: {},
        };
        const res = await api.handleRequest(request);
        expect(dummyHandler).toBeCalledTimes(1);
        expect(res).toBe('dummyResponse');
      });

      test('handles DELETE /pets request with methodNotAllowed handler', async () => {
        const api = new OpenAPIBackend({ definition });
        const dummyHandler = jest.fn(() => 'dummyResponse');
        api.register('methodNotAllowed', dummyHandler);
        await api.init();

        const request = {
          method: 'delete',
          path: '/pets',
          headers: {},
        };
        const res = await api.handleRequest(request);
        expect(dummyHandler).toBeCalledTimes(1);
        expect(res).toBe('dummyResponse');
      });

      test('handles DELETE /pets request with notFound handler if methodNotAllowed is not registered', async () => {
        const api = new OpenAPIBackend({ definition });
        const dummyHandler = jest.fn(() => 'dummyResponse');
        api.register('notFound', dummyHandler);
        await api.init();

        const request = {
          method: 'delete',
          path: '/pets',
          headers: {},
        };
        const res = await api.handleRequest(request);
        expect(dummyHandler).toBeCalledTimes(1);
        expect(res).toBe('dummyResponse');
      });
    });

    describe('auth', () => {
      test('calls registered security handlers', async () => {
        const api = new OpenAPIBackend({ definition });
        api.register('notImplemented', () => 'dummyResponse');

        const dummyHandler = jest.fn(() => 'dummyResponse');
        api.registerSecurityHandler('basicAuth', dummyHandler);
        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(dummyHandler).toBeCalledTimes(1);
      });

      describe('with sync security handler', () => {
        test('adds security handler results to the context object', async () => {
          const api = new OpenAPIBackend({ definition });
          let context: Partial<Context> = {};
          api.register('notImplemented', (c) => {
            context = c;
          });

          api.registerSecurityHandler('basicAuth', () => 'dummyHandlerResult');
          await api.init();

          const request = {
            method: 'get',
            path: '/pets',
            headers: {},
          };
          await api.handleRequest(request);

          expect(context.security).toHaveProperty('basicAuth');
          expect(context.security?.basicAuth).toBe('dummyHandlerResult');
        });
      });

      describe('with async security handler', () => {
        test('adds security handler results to the context object', async () => {
          const api = new OpenAPIBackend({ definition });
          let context: Partial<Context> = {};
          api.register('notImplemented', (c) => {
            context = c;
          });

          api.registerSecurityHandler('basicAuth', async () => await Promise.resolve('dummyHandlerResult'));
          await api.init();

          const request = {
            method: 'get',
            path: '/pets',
            headers: {},
          };
          await api.handleRequest(request);

          expect(context.security).toHaveProperty('basicAuth');
          expect(context.security?.basicAuth).toBe('dummyHandlerResult');
        });
      });

      test('sets security handler results to undefined if no handler is registered', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(context.security).toHaveProperty('basicAuth');
        expect(context.security?.basicAuth).toBe(undefined);
      });

      test('sets context.security.authorized=true if security requirements are met', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        api.registerSecurityHandler('basicAuth', async () => 1); // truthy values are interpreted as auth success

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(context.security?.authorized).toBe(true);
      });

      test('sets context.security.authorized=true for an api key search operation', async () => {
        const xquikDefinition: OpenAPIV3_1.Document = {
          ...meta,
          paths: {
            '/api/v1/x/tweets/search': {
              get: {
                operationId: 'searchTweets',
                parameters: [
                  {
                    name: 'q',
                    in: 'query',
                    required: true,
                    schema: { type: 'string' },
                  },
                  {
                    name: 'limit',
                    in: 'query',
                    required: false,
                    schema: { type: 'integer', default: 20, maximum: 200 },
                  },
                ],
                security: [{ apiKey: [] }, { oauthBearer: [] }, {}],
                responses,
              },
            },
          },
          components: {
            securitySchemes: {
              apiKey: {
                type: 'apiKey',
                in: 'header',
                name: 'x-api-key',
              },
              oauthBearer: {
                type: 'http',
                scheme: 'bearer',
              },
            },
          },
        };
        const api = new OpenAPIBackend({ definition: xquikDefinition });
        let context: Partial<Context> = {};
        api.register('searchTweets', (c) => {
          context = c;
          return {
            tweets: [],
            has_next_page: false,
            next_cursor: '',
          };
        });
        api.registerSecurityHandler('apiKey', (c) => c.request.headers['x-api-key'] === 'test-key');

        await api.init();
        const result = await api.handleRequest({
          method: 'get',
          path: '/api/v1/x/tweets/search?q=openapi',
          headers: { 'x-api-key': 'test-key' },
        });

        expect(result).toEqual({
          tweets: [],
          has_next_page: false,
          next_cursor: '',
        });
        expect(context.security?.apiKey).toBe(true);
        expect(context.security?.authorized).toBe(true);
      });

      test('sets context.security.authorized=false if security requirements not met', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        api.registerSecurityHandler('basicAuth', () => null); // falsy values are interpreted as failed auth

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(context.security?.authorized).toBe(false);
      });

      test('sets context.security.authorized=false if handler returns a bare { error } object', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        // returning an object with an error key is interpreted as failed auth
        api.registerSecurityHandler('basicAuth', () => ({ error: 'missing token' }));

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(context.security?.authorized).toBe(false);
      });

      test('sets context.security.authorized=false if handler returns a multi-key { error, user } object', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        // an error object carrying additional properties must still fail auth
        api.registerSecurityHandler('basicAuth', () => ({ error: 'missing token', user: null }));

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(context.security?.authorized).toBe(false);
      });

      test('sets context.security.authorized=false if handler returns a multi-key { error, statusCode } object', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        api.registerSecurityHandler('basicAuth', () => ({ error: 'unauthorized', statusCode: 401 }));

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(context.security?.authorized).toBe(false);
      });

      test('sets context.security.authorized=true if handler returns an object with a falsy error', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        // a falsy `error` (e.g. the "no error, here's the user" success pattern) is not a rejection
        api.registerSecurityHandler('basicAuth', () => ({ error: null, user: { id: 1 } }));

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(context.security?.authorized).toBe(true);
      });

      test('sets context.security.authorized=false if handler throws', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        api.registerSecurityHandler('basicAuth', () => {
          throw new Error('no creds');
        });

        await api.init();
        await api.handleRequest({ method: 'get', path: '/pets', headers: {} });

        expect(context.security?.authorized).toBe(false);
      });

      test('sets context.security.authorized=false if handler rejects with no reason', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        api.registerSecurityHandler('basicAuth', () => Promise.reject());

        await api.init();
        await api.handleRequest({ method: 'get', path: '/pets', headers: {} });

        expect(context.security?.authorized).toBe(false);
      });

      test('sets context.security.authorized=false if handler throws a falsy value', async () => {
        const api = new OpenAPIBackend({ definition });
        let context: Partial<Context> = {};
        api.register('notImplemented', (c) => {
          context = c;
        });
        api.registerSecurityHandler('basicAuth', () => {
          throw null;
        });

        await api.init();
        await api.handleRequest({ method: 'get', path: '/pets', headers: {} });

        expect(context.security?.authorized).toBe(false);
      });

      test('does not call operation handler if handler rejects with no reason', async () => {
        const api = new OpenAPIBackend({ definition });
        const mockHandler = jest.fn();
        api.register('getPets', mockHandler);
        api.register('unauthorizedHandler', () => null);
        api.registerSecurityHandler('basicAuth', () => Promise.reject());

        await api.init();
        await api.handleRequest({ method: 'get', path: '/pets', headers: {} });

        expect(mockHandler).not.toBeCalled();
      });

      test('does not let a scheme named authorized overwrite context.security.authorized', async () => {
        const collidingDefinition: OpenAPIV3_1.Document = {
          ...meta,
          components: {
            securitySchemes: {
              authorized: { type: 'apiKey', in: 'header', name: 'x-a' },
              second: { type: 'apiKey', in: 'header', name: 'x-b' },
            },
          },
          paths: {
            '/pets': {
              get: {
                operationId: 'getPets',
                security: [{ authorized: [], second: [] }],
                responses,
              },
            },
          },
        };
        const api = new OpenAPIBackend({ definition: collidingDefinition });
        let context: Partial<Context> = {};
        api.register('getPets', (c) => {
          context = c;
        });
        api.registerSecurityHandler('authorized', () => ({ user: 'ok' }));
        api.registerSecurityHandler('second', () => false);

        await api.init();
        await api.handleRequest({ method: 'get', path: '/pets', headers: {} });

        expect(context.security?.authorized).toBe(false);
      });

      test('does not call operation handler if handler returns a multi-key error object', async () => {
        const api = new OpenAPIBackend({ definition });
        const mockHandler = jest.fn();
        api.register('getPets', mockHandler);
        api.register('unauthorizedHandler', () => null);
        api.registerSecurityHandler('basicAuth', () => ({ error: 'missing token', user: null }));

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(mockHandler).not.toBeCalled();
      });

      test('calls unauthorizedHandler on failed auth', async () => {
        const api = new OpenAPIBackend({ definition });
        const dummyHandler = jest.fn(() => 'failedAuthResponse');
        api.register('unauthorizedHandler', dummyHandler);
        api.registerSecurityHandler('basicAuth', () => false); // falsy values are interpreted as failed auth

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        const res = await api.handleRequest(request);
        expect(dummyHandler).toBeCalledTimes(1);
        expect(res).toBe('failedAuthResponse');
      });

      test('does not call operation handler if requirements are not met and unauthorizedHandler is defined', async () => {
        const api = new OpenAPIBackend({ definition });
        const mockHandler = jest.fn();
        api.register('getPets', mockHandler);
        api.register('unauthorizedHandler', () => null);
        api.registerSecurityHandler('basicAuth', async () => false); // falsy values are interpreted as failed auth

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(mockHandler).not.toBeCalled();
      });

      test('calls operation handler if requirements are met and unauthorizedHandler is defined', async () => {
        const api = new OpenAPIBackend({ definition });
        const mockHandler = jest.fn();
        api.register('getPets', mockHandler);
        api.register('unauthorizedHandler', () => null);
        api.registerSecurityHandler('basicAuth', async () => Promise.resolve(true)); // truthy values are interpreted as succeeded auth

        await api.init();

        const request = {
          method: 'get',
          path: '/pets',
          headers: {},
        };
        await api.handleRequest(request);

        expect(mockHandler).toBeCalled();
      });

      describe('without unauthorizedHandler', () => {
        test('rejects with 401 in strict mode if requirements are not met', async () => {
          const api = new OpenAPIBackend({ definition, strict: true });
          const mockHandler = jest.fn();
          api.register('getPets', mockHandler);
          api.registerSecurityHandler('basicAuth', () => false);
          await api.init();

          const request = {
            method: 'get',
            path: '/pets',
            headers: {},
          };
          await expect(api.handleRequest(request)).rejects.toThrow(/^401-unauthorized/);
          expect(mockHandler).not.toBeCalled();
        });

        test('calls operation handler in strict mode if requirements are met', async () => {
          const api = new OpenAPIBackend({ definition, strict: true });
          const mockHandler = jest.fn(() => 'dummyResponse');
          api.register('getPets', mockHandler);
          api.registerSecurityHandler('basicAuth', () => true);
          await api.init();

          const request = {
            method: 'get',
            path: '/pets',
            headers: {},
          };
          const res = await api.handleRequest(request);
          expect(res).toBe('dummyResponse');
          expect(mockHandler).toBeCalledTimes(1);
        });

        test('calls operation handler and warns once in non-strict mode if requirements are not met', async () => {
          const warn = console.warn;
          console.warn = jest.fn();

          const api = new OpenAPIBackend({ definition });
          let context: Partial<Context> = {};
          const mockHandler = jest.fn((c) => {
            context = c;
          });
          api.register('getPets', mockHandler);
          api.registerSecurityHandler('basicAuth', () => false);
          await api.init();

          const request = {
            method: 'get',
            path: '/pets',
            headers: {},
          };
          await api.handleRequest(request);
          await api.handleRequest(request);

          expect(mockHandler).toBeCalledTimes(2);
          expect(context.security?.authorized).toBe(false);
          expect(console.warn).toBeCalledTimes(1);
          console.warn = warn; // reset console.warn
        });
      });
    });

    describe('validation option', () => {
      const validationDefinition: OpenAPIV3_1.Document = {
        ...meta,
        paths: {
          '/pets/{id}': {
            get: {
              operationId: 'getPetById',
              responses,
              parameters: [
                {
                  name: 'id',
                  in: 'path',
                  required: true,
                  schema: {
                    type: 'integer',
                  },
                },
              ],
            },
          },
        },
      };

      test('uses validate predicate and skips validation when predicate returns false', async () => {
        let seenContext: Context | undefined;
        let seenArg: string | undefined;
        const validate = jest.fn((context: Context, arg: string) => {
          seenContext = context;
          seenArg = arg;
          return false;
        });
        const api = new OpenAPIBackend({ definition: validationDefinition, validate });
        const operationHandler = jest.fn(() => 'operation-response');
        const validationFailHandler = jest.fn(() => 'validation-failed');
        api.register('getPetById', operationHandler);
        api.register('validationFail', validationFailHandler);
        await api.init();

        const request = {
          method: 'get',
          path: '/pets/not-an-integer',
          headers: {},
        };
        const res = await api.handleRequest(request, 'handler-arg');

        expect(validate).toBeCalledTimes(1);
        expect(seenContext?.operation.operationId).toBe('getPetById');
        expect(seenArg).toBe('handler-arg');
        expect(validationFailHandler).not.toBeCalled();
        expect(operationHandler).toBeCalledTimes(1);
        expect(res).toBe('operation-response');
      });

      test('runs validation when validate predicate returns true', async () => {
        const api = new OpenAPIBackend({ definition: validationDefinition, validate: () => true });
        const operationHandler = jest.fn(() => 'operation-response');
        const validationFailHandler = jest.fn(() => 'validation-failed');
        api.register('getPetById', operationHandler);
        api.register('validationFail', validationFailHandler);
        await api.init();

        const request = {
          method: 'get',
          path: '/pets/not-an-integer',
          headers: {},
        };
        const res = await api.handleRequest(request);

        expect(validationFailHandler).toBeCalledTimes(1);
        expect(operationHandler).not.toBeCalled();
        expect(res).toBe('validation-failed');
      });

      test('validates requests by default', async () => {
        const api = new OpenAPIBackend({ definition: validationDefinition });
        const operationHandler = jest.fn(() => 'operation-response');
        const validationFailHandler = jest.fn(() => 'validation-failed');
        api.register('getPetById', operationHandler);
        api.register('validationFail', validationFailHandler);
        await api.init();

        const request = {
          method: 'get',
          path: '/pets/not-an-integer',
          headers: {},
        };
        const res = await api.handleRequest(request);

        expect(validationFailHandler).toBeCalledTimes(1);
        expect(operationHandler).not.toBeCalled();
        expect(res).toBe('validation-failed');
      });

      describe('without validationFail handler', () => {
        test('rejects with 400 in strict mode if validation fails', async () => {
          const api = new OpenAPIBackend({ definition: validationDefinition, strict: true });
          const operationHandler = jest.fn(() => 'operation-response');
          api.register('getPetById', operationHandler);
          await api.init();

          const request = {
            method: 'get',
            path: '/pets/not-an-integer',
            headers: {},
          };
          await expect(api.handleRequest(request)).rejects.toThrow(/^400-validationFail/);
          expect(operationHandler).not.toBeCalled();
        });

        test('calls operation handler in strict mode if validation passes', async () => {
          const api = new OpenAPIBackend({ definition: validationDefinition, strict: true });
          const operationHandler = jest.fn(() => 'operation-response');
          api.register('getPetById', operationHandler);
          await api.init();

          const request = {
            method: 'get',
            path: '/pets/1',
            headers: {},
          };
          const res = await api.handleRequest(request);
          expect(res).toBe('operation-response');
          expect(operationHandler).toBeCalledTimes(1);
        });

        test('calls operation handler and warns once in non-strict mode if validation fails', async () => {
          const warn = console.warn;
          console.warn = jest.fn();

          const api = new OpenAPIBackend({ definition: validationDefinition });
          let context: Partial<Context> = {};
          const operationHandler = jest.fn((c) => {
            context = c;
            return 'operation-response';
          });
          api.register('getPetById', operationHandler);
          await api.init();

          const request = {
            method: 'get',
            path: '/pets/not-an-integer',
            headers: {},
          };
          await api.handleRequest(request);
          await api.handleRequest(request);

          expect(operationHandler).toBeCalledTimes(2);
          expect(context.validation?.valid).toBe(false);
          expect(console.warn).toBeCalledTimes(1);
          console.warn = warn; // reset console.warn
        });

        test('uses a registered 400 handler as validationFail handler', async () => {
          const api = new OpenAPIBackend({ definition: validationDefinition, strict: true });
          const operationHandler = jest.fn(() => 'operation-response');
          const badRequestHandler = jest.fn(() => 'bad-request');
          api.register('getPetById', operationHandler);
          api.register('400', badRequestHandler);
          await api.init();

          const request = {
            method: 'get',
            path: '/pets/not-an-integer',
            headers: {},
          };
          const res = await api.handleRequest(request);
          expect(res).toBe('bad-request');
          expect(badRequestHandler).toBeCalledTimes(1);
          expect(operationHandler).not.toBeCalled();
        });
      });

      test('validates requests when validate is explicitly undefined', async () => {
        const api = new OpenAPIBackend({ definition: validationDefinition, validate: undefined });
        const operationHandler = jest.fn(() => 'operation-response');
        const validationFailHandler = jest.fn(() => 'validation-failed');
        api.register('getPetById', operationHandler);
        api.register('validationFail', validationFailHandler);
        await api.init();

        const request = {
          method: 'get',
          path: '/pets/not-an-integer',
          headers: {},
        };
        const res = await api.handleRequest(request);

        expect(validationFailHandler).toBeCalledTimes(1);
        expect(operationHandler).not.toBeCalled();
        expect(res).toBe('validation-failed');
      });

      test('skips validation and validator init when validate is false', async () => {
        const api = new OpenAPIBackend({ definition: validationDefinition, validate: false });
        const operationHandler = jest.fn(() => 'operation-response');
        const validationFailHandler = jest.fn(() => 'validation-failed');
        api.register('getPetById', operationHandler);
        api.register('validationFail', validationFailHandler);
        await api.init();

        // no Ajv validators are built when validation is disabled
        expect(api.validator).toBeUndefined();

        const request = {
          method: 'get',
          path: '/pets/not-an-integer',
          headers: {},
        };
        const res = await api.handleRequest(request);

        expect(validationFailHandler).not.toBeCalled();
        expect(operationHandler).toBeCalledTimes(1);
        expect(res).toBe('operation-response');
      });
    });
  });

  describe('types coercion', () => {
    test('coerces query types', async () => {
      const api = new OpenAPIBackend({ definition, coerceTypes: true });
      const dummyHandler = jest.fn((c) => c.request);
      api.register('getPetById', dummyHandler);
      await api.init();

      const request = {
        method: 'get',
        path: '/pets/1',
        headers: {},
        query: {
          breed: 'corgi',
          age: '5',
        },
      };

      const res = await api.handleRequest(request);
      expect(dummyHandler).toHaveBeenCalledTimes(1);

      expect(res.query).toStrictEqual({ breed: 'corgi', age: 5 });
    });

    test('coerces query types disabled by default', async () => {
      const api = new OpenAPIBackend({ definition });
      const dummyHandler = jest.fn((c) => c.request);
      api.register('getPetById', dummyHandler);
      await api.init();

      const request = {
        method: 'get',
        path: '/pets/1',
        headers: {},
        query: {
          breed: 'corgi',
          age: '5',
        },
      };

      const res = await api.handleRequest(request);
      expect(dummyHandler).toHaveBeenCalledTimes(1);

      expect(res.query).toStrictEqual({ breed: 'corgi', age: '5' });
    });
  });

  describe('.mockResponseForOperation', () => {
    const exampleGarfield = {
      id: 1,
      name: 'Garfield',
    };
    const exampleGarfieldWithTag = {
      id: 1,
      tag: 'Lost',
    };
    const exampleOdey = {
      id: 2,
      name: 'Odey',
    };

    const mockDefinition = {
      ...meta,
      paths: {
        '/pets': {
          get: {
            operationId: 'getPets',
            responses: {
              200: { $ref: '#/components/responses/PetsListWithExample' },
            },
          },
          post: {
            operationId: 'createPet',
            responses: {
              201: { $ref: '#/components/responses/SinglePetWithResponseSchema' },
            },
          },
        },
      },
      components: {
        schemas: {
          PetWithName: {
            type: 'object',
            properties: {
              id: {
                type: 'integer',
                minimum: 1,
              },
              name: {
                type: 'string',
                example: 'Garfield',
              },
            },
          },
          PetWithTag: {
            type: 'object',
            properties: {
              id: {
                type: 'integer',
                minimum: 1,
              },
              tag: {
                type: 'string',
                example: 'Lost',
              },
            },
          },
        },
        responses: {
          SinglePetWithResponseSchema: {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/PetWithName',
                },
              },
            },
          },
          SimplePetsListWithExample: {
            description: 'ok',
            content: {
              'application/json': {
                example: [exampleGarfield],
              },
            },
          },
          SimplePetsListWithExamplesArray: {
            description: 'ok',
            content: {
              'application/json': {
                examples: {
                  garfield: {
                    value: [exampleGarfield, exampleOdey],
                  },
                },
              },
            },
          },
          SimplePetsListWithResponseSchema: {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: {
                    $ref: '#/components/schemas/PetWithName',
                  },
                },
              },
            },
          },
          AllOfPetsListWithResponseSchema: {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    allOf: [{ $ref: '#/components/schemas/PetWithName' }, { $ref: '#/components/schemas/PetWithTag' }],
                  },
                },
              },
            },
          },
          AnyOfPetsListWithResponseSchema: {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    anyOf: [{ $ref: '#/components/schemas/PetWithName' }, { $ref: '#/components/schemas/PetWithTag' }],
                  },
                },
              },
            },
          },
          OneOfPetsListWithResponseSchema: {
            description: 'ok',
            content: {
              'application/json': {
                schema: {
                  type: 'array',
                  items: {
                    type: 'object',
                    oneOf: [{ $ref: '#/components/schemas/PetWithName' }, { $ref: '#/components/schemas/PetWithTag' }],
                  },
                },
              },
            },
          },
        },
      },
    };

    const api = new OpenAPIBackend({ definition: mockDefinition as OpenAPIV3_1.Document });

    test('mocks getPets with example object', async () => {
      const { paths } = mockDefinition;
      paths['/pets'].get.responses = {
        200: { $ref: '#/components/responses/SimplePetsListWithExample' },
      };
      await api.init();
      const { status, mock } = api.mockResponseForOperation('getPets');
      expect(status).toBe(200);
      expect(mock).toMatchObject([exampleGarfield]);
    });

    test('mocks getPets with examples array', async () => {
      const { paths } = mockDefinition;
      paths['/pets'].get.responses = {
        200: { $ref: '#/components/responses/SimplePetsListWithExamplesArray' },
      };
      await api.init();
      const { status, mock } = api.mockResponseForOperation('getPets');
      expect(status).toBe(200);
      expect(mock).toMatchObject([exampleGarfield, exampleOdey]);
    });

    test('mocks getPets with response schema', async () => {
      const { paths } = mockDefinition;
      paths['/pets'].get.responses = {
        200: { $ref: '#/components/responses/SimplePetsListWithResponseSchema' },
      };
      await api.init();
      const { status, mock } = api.mockResponseForOperation('getPets');
      expect(status).toBe(200);
      expect(mock).toMatchObject([exampleGarfield]);
    });

    test('mocks getPets with response schema containing allOf', async () => {
      const { paths } = mockDefinition;
      paths['/pets'].get.responses = {
        200: { $ref: '#/components/responses/AnyOfPetsListWithResponseSchema' },
      };
      await api.init();
      const { status, mock } = api.mockResponseForOperation('getPets');
      expect(status).toBe(200);
      expect(mock).toMatchObject([exampleGarfield, exampleGarfieldWithTag]);
    });

    test('mocks getPets with response schema containing anyOf', async () => {
      const { paths } = mockDefinition;
      paths['/pets'].get.responses = {
        200: { $ref: '#/components/responses/AnyOfPetsListWithResponseSchema' },
      };
      await api.init();
      const { status, mock } = api.mockResponseForOperation('getPets');
      expect(status).toBe(200);
      expect(mock).toMatchObject([exampleGarfield, exampleGarfieldWithTag]);
    });

    test('mocks getPets with response schema containing oneOf', async () => {
      const { paths } = mockDefinition;
      paths['/pets'].get.responses = {
        200: { $ref: '#/components/responses/OneOfPetsListWithResponseSchema' },
      };
      await api.init();
      const { status, mock } = api.mockResponseForOperation('getPets');
      expect(status).toBe(200);
      expect(mock).toMatchObject([exampleGarfield]);
    });

    test('mocks createPet with response schema', async () => {
      const { paths } = mockDefinition;
      paths['/pets'].post.responses = {
        201: { $ref: '#/components/responses/SinglePetWithResponseSchema' },
      };
      await api.init();
      const { status, mock } = api.mockResponseForOperation('createPet');
      expect(status).toBe(201);
      expect(mock).toMatchObject(exampleGarfield);
    });

    describe('response headers', () => {
      const headersDefinition = {
        openapi: '3.1.0',
        info: { title: 'api', version: '1.0.0' },
        paths: {
          '/pets': {
            get: {
              operationId: 'getPets',
              responses: {
                200: {
                  description: 'ok',
                  headers: {
                    'X-Rate-Limit': { schema: { type: 'integer', example: 100 } },
                    'X-Request-Id': { schema: { type: 'string' }, example: 'abc-123' },
                    'X-Trace-Id': {
                      schema: { type: 'string' },
                      examples: { first: { value: 'trace-1' }, second: { value: 'trace-2' } },
                    },
                    'X-Zero': { schema: { type: 'integer' }, example: 0 },
                    'X-External': {
                      schema: { type: 'string', enum: ['from-schema'] },
                      examples: { ext: { externalValue: 'https://example.com/header.txt' } },
                    },
                    'X-No-Value': { description: 'no schema or example' },
                    'Content-Type': { schema: { type: 'string' }, example: 'text/plain' },
                  },
                  content: { 'application/json': { example: [{ id: 1 }] } },
                },
                201: {
                  description: 'object headers',
                  headers: {
                    'X-Role': { schema: { type: 'object' }, example: { role: 'admin', id: 1 } },
                    'X-Role-Exploded': { schema: { type: 'object' }, explode: true, example: { role: 'admin', id: 1 } },
                    'X-Generated': { schema: { type: 'object', properties: { id: { type: 'integer', enum: [5] } } } },
                  },
                },
                204: {
                  description: 'no content',
                  headers: { 'X-Total-Count': { schema: { type: 'integer', enum: [42] } } },
                },
                400: { $ref: '#/components/responses/Bad' },
                404: { description: 'not found' },
              },
            },
          },
        },
        components: {
          responses: {
            Bad: { description: 'bad', headers: { 'X-Error-Code': { schema: { type: 'string' }, example: 'E1' } } },
          },
        },
      };
      const api = new OpenAPIBackend({ definition: headersDefinition as OpenAPIV3_1.Document });

      beforeAll(() => api.init());

      test('mocks headers from examples and schemas', () => {
        const { status, mock, headers } = api.mockResponseForOperation('getPets');
        expect(status).toBe(200);
        expect(mock).toEqual([{ id: 1 }]);
        expect(headers).toEqual({
          'X-Rate-Limit': 100,
          'X-Request-Id': 'abc-123',
          'X-Trace-Id': 'trace-1',
          'X-Zero': 0,
          'X-External': 'from-schema',
        });
      });

      test('serializes object headers with the simple style', () => {
        const { headers } = api.mockResponseForOperation('getPets', { code: 201 });
        expect(headers).toEqual({
          'X-Role': 'role,admin,id,1',
          'X-Role-Exploded': 'role=admin,id=1',
          'X-Generated': 'id,5',
        });
      });

      test('mocks headers of a response without content', () => {
        const { status, headers } = api.mockResponseForOperation('getPets', { code: 204 });
        expect(status).toBe(204);
        expect(headers).toEqual({ 'X-Total-Count': 42 });
      });

      test('mocks headers of a referenced response', () => {
        const { headers } = api.mockResponseForOperation('getPets', { code: 400 });
        expect(headers).toEqual({ 'X-Error-Code': 'E1' });
      });

      test('returns empty headers when the response defines none', () => {
        expect(api.mockResponseForOperation('getPets', { code: 404 }).headers).toEqual({});
        expect(api.mockResponseForOperation('unknownOperation').headers).toEqual({});
      });
    });
  });

  describe('lifecycle handlers', () => {
    const definition = {
      openapi: '3.1.0',
      info: {
        title: 'api',
        version: '1.0.0',
      },
      paths: {
        '/pets': {
          get: {
            operationId: 'getPets',
            responses: {
              200: { description: 'ok' },
            },
          },
        },
      },
      security: [
        {
          basicAuth: [],
        },
      ],
      components: {
        securitySchemes: {
          basicAuth: {
            type: 'http',
            scheme: 'basic',
          },
        },
      },
    } as OpenAPIV3_1.Document;

    let api: OpenAPIBackend<OpenAPIV3_1.Document>;
    let request: Request;
    let resultOrder: string[];

    beforeEach(async () => {
      api = new OpenAPIBackend({
        definition,
      });

      resultOrder = [];
      request = {
        method: 'get',
        path: '/pets',
        headers: {},
      };

      const addToResultOrder = (name: string) => jest.fn(async () => resultOrder.push(name));

      api.register('getPets', addToResultOrder('operationHandler'));
      api.register('notFound', addToResultOrder('notFoundHandler'));
      api.register('methodNotAllowed', addToResultOrder('methodNotAllowedHandler'));
      api.register('unauthorizedHandler', addToResultOrder('unauthorizedHandler'));
      api.register('preRoutingHandler', addToResultOrder('preRoutingHandler'));
      api.register('postRoutingHandler', addToResultOrder('postRoutingHandler'));
      api.register('postSecurityHandler', addToResultOrder('postSecurityHandler'));
      api.register('preOperationHandler', addToResultOrder('preOperationHandler'));
      api.register('postResponseHandler', addToResultOrder('postResponseHandler'));
      api.registerSecurityHandler('basicAuth', () => true);

      await api.init();
    });

    test('should execute handlers in the correct order for a valid request', async () => {
      await api.handleRequest(request);

      expect(resultOrder).toEqual([
        'preRoutingHandler',
        'postRoutingHandler',
        'postSecurityHandler',
        'preOperationHandler',
        'operationHandler',
        'postResponseHandler',
      ]);
    });

    test('should execute handlers in the correct order when route is not found', async () => {
      request.path = '/unknown';
      await api.handleRequest(request);

      expect(resultOrder).toEqual([
        'preRoutingHandler',
        'postRoutingHandler',
        'notFoundHandler',
        'postResponseHandler',
      ]);
    });

    test('should execute handlers in the correct order when method is not allowed', async () => {
      request.method = 'post'; // No POST handler defined in this path
      await api.handleRequest(request);

      expect(resultOrder).toEqual([
        'preRoutingHandler',
        'postRoutingHandler',
        'methodNotAllowedHandler',
        'postResponseHandler',
      ]);
    });

    test('should execute handlers in the correct order when unauthorized', async () => {
      api.registerSecurityHandler('basicAuth', () => false);

      await api.handleRequest(request);

      expect(resultOrder).toEqual([
        'preRoutingHandler',
        'postRoutingHandler',
        'postSecurityHandler',
        'unauthorizedHandler',
        'postResponseHandler',
      ]);
    });
  });
});
