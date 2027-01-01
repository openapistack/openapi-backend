/* eslint-disable @typescript-eslint/no-explicit-any */

import { OpenAPIRouter, Operation } from './router';
import { OpenAPIBackend, Context } from './backend';
import { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';

const headers = { accept: 'application/json' };

const responses: OpenAPIV3.ResponsesObject & OpenAPIV3_1.ResponsesObject = {
  200: { description: 'ok' },
};

const pathId: OpenAPIV3_1.ParameterObject = {
  name: 'id',
  in: 'path',
  required: true,
  schema: {
    type: 'integer',
  },
};

const hobbyId: OpenAPIV3_1.ParameterObject = {
  name: 'hobbyId',
  in: 'path',
  required: true,
  schema: {
    type: 'integer',
  },
};

const queryLimit: OpenAPIV3_1.ParameterObject = {
  name: 'limit',
  in: 'query',
  schema: {
    type: 'integer',
    minimum: 1,
    maximum: 100,
  },
};

const queryFilter: OpenAPIV3_1.ParameterObject = {
  name: 'filter',
  in: 'query',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          hasOwner: {
            type: 'boolean',
          },
          age: {
            type: 'integer',
          },
          name: {
            type: 'string',
          },
        },
      },
    },
  },
};

const definition: OpenAPIV3_1.Document = {
  openapi: '3.1.0',
  info: {
    title: 'api',
    version: '1.0.0',
  },
  paths: {
    '/': {
      get: {
        operationId: 'apiRoot',
        responses,
      },
    },
    '/pets': {
      get: {
        operationId: 'getPets',
        responses,
      },
      post: {
        operationId: 'createPet',
        responses,
      },
      parameters: [queryLimit, queryFilter],
    },
    '/pets/{id}': {
      get: {
        operationId: 'getPetById',
        responses,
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
    '/pets/{id}/hobbies/{hobbyId}': {
      get: {
        operationId: 'getPetHobbies',
        responses,
      },
      parameters: [pathId, hobbyId],
    },
    '/pets/meta': {
      get: {
        operationId: 'getPetsMeta',
        responses,
      },
    },
  },
};

describe('OpenAPIRouter', () => {
  describe('.parseRequest', () => {
    const api = new OpenAPIRouter({ definition });

    test('parses requests', () => {
      const request = { path: '/', method: 'get', headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.path).toEqual('/');
      expect(parsedRequest.method).toEqual('get');
      expect(parsedRequest.query).toEqual({});
      expect(parsedRequest.headers).toEqual(headers);
    });

    test('parses request body passed as object', () => {
      const payload = { horse: 1 };
      const request = { path: '/pets', method: 'post', body: payload, headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.requestBody).toEqual(payload);
    });

    test('parses request body passed as JSON', () => {
      const payload = { horse: 1 };
      const request = { path: '/pets', method: 'post', body: JSON.stringify(payload), headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.requestBody).toEqual(payload);
    });

    test('parses path parameters', () => {
      const request = { path: '/pets/123', method: 'get', headers };
      const operation = api.getOperation('getPetById')!;

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.params).toEqual({ id: '123' });
    });

    test('parses path parameters next to regex metacharacters in the template', () => {
      const str: OpenAPIV3_1.ParameterObject['schema'] = { type: 'string' };
      const pathParam = (name: string): OpenAPIV3_1.ParameterObject => ({
        name,
        in: 'path',
        required: true,
        schema: str,
      });
      const router = new OpenAPIRouter({
        definition: {
          openapi: '3.1.0',
          info: { title: 'api', version: '1.0.0' },
          paths: {
            '/files/{name}.{ext}': {
              get: { operationId: 'getFile', responses, parameters: [pathParam('name'), pathParam('ext')] },
            },
            '/reports/{id}.json': {
              get: { operationId: 'getReport', responses, parameters: [pathParam('id')] },
            },
            '/sum/{a}+{b}': {
              get: { operationId: 'getSum', responses, parameters: [pathParam('a'), pathParam('b')] },
            },
            '/query/({q})': {
              get: { operationId: 'getQuery', responses, parameters: [pathParam('q')] },
            },
          },
        },
      });
      const parse = (path: string) => {
        const request = { path, method: 'get', headers };
        return router.parseRequest(request, router.matchOperation(request)!).params;
      };

      expect(parse('/files/report.pdf')).toEqual({ name: 'report', ext: 'pdf' });
      expect(parse('/files/archive.tar.gz')).toEqual({ name: 'archive.tar', ext: 'gz' });
      expect(parse('/reports/42.json')).toEqual({ id: '42' });
      expect(parse('/sum/1+2')).toEqual({ a: '1', b: '2' });
      expect(parse('/query/(abc)')).toEqual({ q: 'abc' });
    });

    test('parses query string from path prop', () => {
      const request = { path: '/pets?limit=10', method: 'get', headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.query).toEqual({ limit: '10' });
    });

    test('parses query string from query prop', () => {
      const request = { path: '/pets', query: 'limit=10', method: 'get', headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.query).toEqual({ limit: '10' });
    });

    test('parses query string from query prop starting with ?', () => {
      const request = { path: '/pets', query: '?limit=10', method: 'get', headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.query).toEqual({ limit: '10' });
    });

    test('preserves question marks in query string from path prop', () => {
      const request = { path: '/pets?next=/foo?bar=1&limit=10', method: 'get', headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.query).toEqual({ next: '/foo?bar=1', limit: '10' });
    });

    test('preserves question marks in query string from query prop', () => {
      const request = { path: '/pets', query: 'next=/foo?bar=1&limit=10', method: 'get', headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.query).toEqual({ next: '/foo?bar=1', limit: '10' });
    });

    test('preserves question marks in query string from query prop starting with ?', () => {
      const request = { path: '/pets', query: '?next=/foo?bar=1&limit=10', method: 'get', headers };

      const parsedRequest = api.parseRequest(request);

      expect(parsedRequest.query).toEqual({ next: '/foo?bar=1', limit: '10' });
    });

    test('parses JSON query parameter containing a question mark from path prop', () => {
      const request = { path: '/pets?filter={"name":"why?"}', method: 'get', headers };

      const operation = api.getOperation('getPets')!;
      const parsedRequest = api.parseRequest(request, operation);

      expect(parsedRequest.query.filter).toEqual({ name: 'why?' });
    });

    test("parses query string content 'application/json' as JSON", () => {
      const filterValue = { age: 4, hasOwner: true, name: 'Spot' };
      const encoded = encodeURI(JSON.stringify(filterValue));
      const request = { path: `/pets?filter=${encoded}`, method: 'get', headers };

      const operation = api.getOperation('getPets')!;
      const parsedRequest = api.parseRequest(request, operation);

      expect(parsedRequest.query.filter).toEqual(filterValue);
    });

    test('leaves malformed json in a content application/json query param as a string instead of throwing', () => {
      const request = { path: '/pets?filter={bad', method: 'get', headers };

      const operation = api.getOperation('getPets')!;
      const parsedRequest = api.parseRequest(request, operation);

      expect(parsedRequest.query.filter).toBe('{bad');
    });

    test('parses query string arrays', () => {
      const request = { path: '/pets?limit=10&limit=20', method: 'get', headers };
      const parsedRequest = api.parseRequest(request);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query string arrays when style=form, explode=false', () => {
      const request = { path: '/pets?limit=10,20', method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'form',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query parameter arrays when style=form, explode=false', () => {
      const request = { path: '/pets', query: { limit: '10,20' }, method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'form',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query string arrays with encoded commas when style=form, explode=false', () => {
      const request = { path: '/pets?limit=10%2C20', method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'form',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query parameter arrays with encoded commas when style=form, explode=false', () => {
      const request = { path: '/pets', query: { limit: '10%2C20' }, method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'form',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query string arrays when style=spaceDelimited, explode=false', () => {
      const request = { path: '/pets?limit=10%2020', method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'spaceDelimited',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query parameter arrays when style=spaceDelimited, explode=false', () => {
      const request = { path: '/pets', query: { limit: '10%2020' }, method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'spaceDelimited',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query string arrays when style=pipeDelimited, explode=false', () => {
      const request = { path: '/pets?limit=10|20', method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'pipeDelimited',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses query parameter arrays when style=pipeDelimited, explode=false', () => {
      const request = { path: '/pets', query: { limit: '10|20' }, method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'pipeDelimited',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request, operation);
      expect(parsedRequest.query).toEqual({ limit: ['10', '20'] });
    });

    test('parses already-coerced array query param with multiple string elements', () => {
      const request = { path: '/pets', query: { keywords: ['hello', 'world'] }, method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'keywords',
          style: 'spaceDelimited',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request as any, operation);
      expect(parsedRequest.query).toEqual({ keywords: ['hello', 'world'] });
    });

    test('parses already-coerced array query param with a single non-string element', () => {
      const request = { path: '/pets', query: { limit: [10] }, method: 'get', headers };
      const operation = api.getOperation('createPet')!;
      operation.parameters = [
        {
          in: 'query',
          name: 'limit',
          style: 'spaceDelimited',
          explode: false,
        },
      ];

      const parsedRequest = api.parseRequest(request as any, operation);
      expect(parsedRequest.query).toEqual({ limit: [10] });
    });

    test('parses path parameter arrays when style=simple', () => {
      const request = { path: '/pets/1,2,3', method: 'get', headers };
      const operation = {
        ...api.getOperation('getPetById')!,
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'array', items: { type: 'integer' } } }],
      } as any;

      expect(api.parseRequest(request, operation).params).toEqual({ id: ['1', '2', '3'] });
      expect(api.parseRequest({ ...request, path: '/pets/1' }, operation).params).toEqual({ id: ['1'] });
    });

    test('does not split path parameters without an array schema', () => {
      const request = { path: '/pets/1,2,3', method: 'get', headers };
      const operation = {
        ...api.getOperation('getPetById')!,
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
      } as any;

      expect(api.parseRequest(request, operation).params).toEqual({ id: '1,2,3' });
    });

    test('parses header parameter arrays when style=simple', () => {
      const request = { path: '/pets', method: 'get', headers: { ...headers, 'X-Ids': '1, 2,3' } };
      const operation = {
        ...api.getOperation('getPets')!,
        parameters: [{ in: 'header', name: 'X-Ids', schema: { type: 'array', items: { type: 'integer' } } }],
      } as any;

      expect(api.parseRequest(request, operation).headers).toEqual({ ...headers, 'x-ids': ['1', '2', '3'] });
    });

    test('parses array-valued header parameter arrays when style=simple', () => {
      const request = { path: '/pets', method: 'get', headers: { ...headers, 'X-Ids': ['1, 2', '3'] } };
      const operation = {
        ...api.getOperation('getPets')!,
        parameters: [{ in: 'header', name: 'X-Ids', schema: { type: 'array', items: { type: 'integer' } } }],
      } as any;

      expect(api.parseRequest(request, operation).headers).toEqual({ ...headers, 'x-ids': ['1', '2', '3'] });
    });

    test('operation-level parameters override path-level parameters when splitting arrays', () => {
      const overrideApi = new OpenAPIRouter({
        definition: {
          openapi: '3.0.0',
          info: { title: 'api', version: '1.0.0' },
          paths: {
            '/pets/{ids}': {
              parameters: [
                { in: 'path', name: 'ids', required: true, schema: { type: 'array', items: { type: 'string' } } },
                { in: 'header', name: 'X-Tags', schema: { type: 'array', items: { type: 'string' } } },
              ],
              get: {
                operationId: 'getPetsByIds',
                responses,
                parameters: [
                  { in: 'path', name: 'ids', required: true, schema: { type: 'string' } },
                  { in: 'header', name: 'X-Tags', schema: { type: 'string' } },
                ],
              },
            },
          },
        },
      });
      const request = { path: '/pets/a,b', method: 'get', headers: { ...headers, 'x-tags': 'a,b' } };
      const parsed = overrideApi.parseRequest(request, overrideApi.getOperation('getPetsByIds'));

      expect(parsed.params).toEqual({ ids: 'a,b' });
      expect(parsed.headers).toEqual({ ...headers, 'x-tags': 'a,b' });
    });

    describe('exploded form object query parameters', () => {
      const idObjectParam: OpenAPIV3_1.ParameterObject = {
        in: 'query',
        name: 'id',
        style: 'form',
        explode: true,
        schema: {
          type: 'object',
          properties: {
            role: { type: 'string' },
            firstName: { type: 'string' },
          },
        },
      };

      test('groups top-level query keys under parameter name when style=form, explode=true', () => {
        const operation = { ...api.getOperation('getPets')!, parameters: [idObjectParam] };
        const parsed = api.parseRequest({ path: '/pets?role=admin&firstName=Alex', method: 'get', headers }, operation);
        expect(parsed.query).toEqual({ id: { role: 'admin', firstName: 'Alex' } });
      });

      test('groups top-level query keys when style and explode are omitted (OpenAPI default)', () => {
        const defaultParam: OpenAPIV3_1.ParameterObject = {
          in: 'query',
          name: 'id',
          schema: idObjectParam.schema,
        };
        const operation = { ...api.getOperation('getPets')!, parameters: [defaultParam] };
        const rawQuery = { role: 'admin', firstName: 'Alex' };
        const parsed = api.parseRequest({ path: '/pets', query: rawQuery, method: 'get', headers }, operation);
        expect(parsed.query).toEqual({ id: { role: 'admin', firstName: 'Alex' } });
        expect(rawQuery).toEqual({ role: 'admin', firstName: 'Alex' });
      });

      test('preserves empty string and falsy values and skips undefined properties', () => {
        const operation = {
          ...api.getOperation('getPets')!,
          parameters: [
            {
              in: 'query',
              name: 'filter',
              schema: {
                type: 'object',
                properties: {
                  role: { type: 'string' },
                  count: { type: 'integer' },
                  active: { type: 'boolean' },
                  missing: { type: 'string' },
                },
              },
            },
          ],
        } as any;
        const parsed = api.parseRequest(
          {
            path: '/pets',
            query: { role: '', count: 0, active: false, missing: undefined } as any,
            method: 'get',
            headers,
          },
          operation,
        );
        expect(parsed.query).toEqual({ filter: { role: '', count: 0, active: false } });
      });

      test('gives explicit query parameters precedence over exploded object properties', () => {
        const roleParam: OpenAPIV3_1.ParameterObject = {
          in: 'query',
          name: 'role',
          schema: { type: 'string' },
        };
        const operation = { ...api.getOperation('getPets')!, parameters: [idObjectParam, roleParam] };
        const parsed = api.parseRequest({ path: '/pets?role=admin&firstName=Alex', method: 'get', headers }, operation);
        expect(parsed.query).toEqual({ role: 'admin', id: { firstName: 'Alex' } });
      });

      test('does not overwrite a query object that already has the parameter name', () => {
        const operation = { ...api.getOperation('getPets')!, parameters: [idObjectParam] };
        const grouped = api.parseRequest(
          { path: '/pets', query: { id: { role: 'admin' } } as any, method: 'get', headers },
          operation,
        );
        expect(grouped.query).toEqual({ id: { role: 'admin' } });

        const conflicting = api.parseRequest({ path: '/pets?id=raw&role=admin', method: 'get', headers }, operation);
        expect(conflicting.query).toEqual({ id: 'raw', role: 'admin' });
      });

      test('first exploded object parameter wins on colliding property names', () => {
        const operation = {
          ...api.getOperation('getPets')!,
          parameters: [
            { in: 'query', name: 'first', schema: { type: 'object', properties: { role: { type: 'string' } } } },
            {
              in: 'query',
              name: 'second',
              schema: { type: 'object', properties: { role: { type: 'string' }, team: { type: 'string' } } },
            },
          ],
        } as any;
        const parsed = api.parseRequest({ path: '/pets?role=admin&team=core', method: 'get', headers }, operation);
        expect(parsed.query).toEqual({ first: { role: 'admin' }, second: { team: 'core' } });
      });

      test('leaves explode: false, deepObject, content, and free-form object params unchanged', () => {
        const nonExploded = { ...idObjectParam, explode: false };
        const deepObject = { ...idObjectParam, style: 'deepObject' as const };
        const jsonContent = {
          in: 'query' as const,
          name: 'id',
          content: { 'application/json': { schema: idObjectParam.schema } },
        };
        const freeForm = {
          in: 'query' as const,
          name: 'id',
          style: 'form' as const,
          explode: true,
          schema: { type: 'object' as const, additionalProperties: { type: 'string' as const } },
        };

        for (const param of [nonExploded, deepObject, jsonContent, freeForm]) {
          const operation = { ...api.getOperation('getPets')!, parameters: [param] };
          const parsed = api.parseRequest(
            { path: '/pets?role=admin&firstName=Alex', method: 'get', headers },
            operation,
          );
          expect(parsed.query).toEqual({ role: 'admin', firstName: 'Alex' });
        }
      });

      test('ignores prototype pollution keys in exploded object parameters', () => {
        const unsafeProps = JSON.parse(
          '{"role":{"type":"string"},"__proto__":{"type":"object"},"constructor":{"type":"string"},"prototype":{"type":"string"}}',
        );
        const operation = {
          ...api.getOperation('getPets')!,
          parameters: [{ in: 'query', name: 'id', schema: { type: 'object', properties: unsafeProps } }],
        } as any;
        const maliciousQuery = JSON.parse(
          '{"role":"admin","__proto__":{"polluted":true},"constructor":"bad","prototype":"bad"}',
        );
        const parsed = api.parseRequest({ path: '/pets', query: maliciousQuery, method: 'get', headers }, operation);
        expect(parsed.query.id).toEqual({ role: 'admin' });
        expect(({} as any).polluted).toBeUndefined();
        expect(Object.prototype.hasOwnProperty.call(parsed.query.id, 'constructor')).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(parsed.query.id, 'prototype')).toBe(false);
      });

      test('handles null query without throwing', () => {
        const operation = { ...api.getOperation('getPets')!, parameters: [idObjectParam] };
        const parsed = api.parseRequest({ path: '/pets', query: null as any, method: 'get', headers }, operation);
        expect(parsed.query).toBeNull();
      });

      test('operation-level parameter overrides path-level exploded object parameter', () => {
        const overrideApi = new OpenAPIRouter({
          definition: {
            openapi: '3.0.0',
            info: { title: 'api', version: '1.0.0' },
            paths: {
              '/users': {
                parameters: [idObjectParam],
                get: {
                  operationId: 'getUsers',
                  responses,
                  parameters: [{ ...idObjectParam, explode: false }],
                },
              },
            },
          },
        });
        const parsed = overrideApi.parseRequest(
          { path: '/users?role=admin&firstName=Alex', method: 'get', headers },
          overrideApi.getOperation('getUsers'),
        );
        expect(parsed.query).toEqual({ role: 'admin', firstName: 'Alex' });
      });
    });
  });

  describe('.getOperations', () => {
    test('leaves out path item parameters the operation overrides', () => {
      const limit = { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 10 } } as const;
      const version = { name: 'X-Version', in: 'header', schema: { type: 'string' } } as const;
      const api = new OpenAPIRouter({
        definition: {
          ...definition,
          paths: {
            '/pets': {
              get: {
                operationId: 'getPets',
                responses,
                parameters: [
                  { ...limit, schema: { type: 'integer', maximum: 100 } },
                  { ...version, name: 'x-version' },
                ],
              },
              parameters: [limit, version, queryFilter],
            },
          },
        },
      });

      expect(api.getOperation('getPets')?.parameters).toEqual([
        { ...limit, schema: { type: 'integer', maximum: 100 } },
        { ...version, name: 'x-version' },
        queryFilter,
      ]);
    });
  });

  describe('.matchOperation', () => {
    const api = new OpenAPIRouter({ definition });

    test('matches GET /', async () => {
      const { operationId } = api.matchOperation({ path: '/', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('apiRoot');
    });

    test('matches GET /pets', async () => {
      const { operationId } = api.matchOperation({ path: '/pets', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getPets');
    });

    test('matches GET /pets/ with trailing slash', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getPets');
    });

    test('matches POST /pets', async () => {
      const { operationId } = api.matchOperation({ path: '/pets', method: 'post', headers }) as Operation;
      expect(operationId).toEqual('createPet');
    });

    test('matches GET /pets/{id}', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/1', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getPetById');
    });

    test('matches PUT /pets/{id}', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/1', method: 'put', headers }) as Operation;
      expect(operationId).toEqual('replacePetById');
    });

    test('matches PATCH /pets/{id}', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/1', method: 'patch', headers }) as Operation;
      expect(operationId).toEqual('updatePetById');
    });

    test('matches DELETE /pets/{id}', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/1', method: 'delete', headers }) as Operation;
      expect(operationId).toEqual('deletePetById');
    });

    test('matches GET /pets/{id}/owner', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/1/owner', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getOwnerByPetId');
    });

    test('matches GET /pets/{id}/hobbies/{hobbyId}', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/1/hobbies/3', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getPetHobbies');
    });

    test('matches GET /pets/meta', async () => {
      const { operationId } = api.matchOperation({ path: '/pets/meta', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getPetsMeta');
    });

    test('does not match GET /v2/pets', async () => {
      const operation = api.matchOperation({ path: '/v2/pets', method: 'get', headers }) as Operation;
      expect(operation).toBe(undefined);
    });

    test('does not match GET //pets', async () => {
      const operation = api.matchOperation({ path: '//pets', method: 'get', headers }) as Operation;
      expect(operation).toBe(undefined);
    });
  });

  describe('.matchOperation with ignoreTrailingSlashes=false', () => {
    const api = new OpenAPIRouter({ definition, ignoreTrailingSlashes: false });

    test('matches GET /', async () => {
      const { operationId } = api.matchOperation({ path: '/', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('apiRoot');
    });

    test('matches GET /pets', async () => {
      const { operationId } = api.matchOperation({ path: '/pets', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getPets');
    });

    test('does not match GET /pets/ with trailing slash', async () => {
      const operation = api.matchOperation({ path: '/pets/', method: 'get', headers }) as Operation;
      expect(operation).toBe(undefined);
    });
  });

  describe('.matchOperation with apiRoot = /api', () => {
    const api = new OpenAPIRouter({ definition, apiRoot: '/api' });

    test('matches GET /api as apiRoot', async () => {
      const { operationId } = api.matchOperation({ path: '/api', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('apiRoot');
    });

    test('matches GET /api/pets as getPets', async () => {
      const { operationId } = api.matchOperation({ path: '/api/pets', method: 'get', headers }) as Operation;
      expect(operationId).toEqual('getPets');
    });

    test('does not match GET /pets', async () => {
      const operation = api.matchOperation({ path: '/pets', method: 'get', headers }) as Operation;
      expect(operation).toBe(undefined);
    });

    test('does not match GET /apiadmin', async () => {
      const operation = api.matchOperation({ path: '/apiadmin', method: 'get', headers }) as Operation;
      expect(operation).toBe(undefined);
    });

    test('does not match GET /apiadmin/pets', async () => {
      const operation = api.matchOperation({ path: '/apiadmin/pets', method: 'get', headers }) as Operation;
      expect(operation).toBe(undefined);
    });
  });

  describe('.matchOperation with strict mode', () => {
    const api = new OpenAPIRouter({ definition });

    test('matches GET /', async () => {
      const { operationId } = api.matchOperation({ path: '/', method: 'get', headers }, true);
      expect(operationId).toEqual('apiRoot');
    });

    test('matches GET /pets', async () => {
      const { operationId } = api.matchOperation({ path: '/pets', method: 'get', headers }, true);
      expect(operationId).toEqual('getPets');
    });

    test('throws a 404 for GET /humans', async () => {
      const call = () => api.matchOperation({ path: '/humans', method: 'get', headers }, true);
      expect(call).toThrowError('404-notFound: no route matches request');
    });

    test('throws a 405 for DELETE /pets', async () => {
      const call = () => api.matchOperation({ path: '/pets', method: 'delete', headers }, true);
      expect(call).toThrowError('405-methodNotAllowed: this method is not registered for the route');
    });
  });
});

describe('OpenAPIBackend', () => {
  describe('.handleRequest', () => {
    const dummyHandlers: { [operationId: string]: jest.Mock<any> } = {};
    const dummyHandler = (operationId: string) => (dummyHandlers[operationId] = jest.fn(() => ({ operationId })));
    const api = new OpenAPIBackend({
      definition,
      handlers: {
        apiRoot: dummyHandler('apiRoot'),
        getPets: dummyHandler('getPets'),
        getPetById: dummyHandler('getPetById'),
        createPet: dummyHandler('createPet'),
        updatePetById: dummyHandler('updatePetById'),
        notImplemented: dummyHandler('notImplemented'),
        notFound: dummyHandler('notFound'),
      },
    });
    beforeAll(() => api.init());

    test('handles GET / and passes context', async () => {
      const res = await api.handleRequest({ method: 'GET', path: '/', headers });
      expect(res).toEqual({ operationId: 'apiRoot' });
      expect(dummyHandlers['apiRoot']).toBeCalled();

      const contextArg = dummyHandlers['apiRoot'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/', headers });
      expect(contextArg.operation.operationId).toEqual('apiRoot');
      expect(contextArg.validation.errors).toBeFalsy();
    });

    test('handles GET /pets and passes context', async () => {
      const res = await api.handleRequest({ method: 'GET', path: '/pets', headers });
      expect(res).toEqual({ operationId: 'getPets' });
      expect(dummyHandlers['getPets']).toBeCalled();

      const contextArg = dummyHandlers['getPets'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/pets', headers });
      expect(contextArg.operation.operationId).toEqual('getPets');
      expect(contextArg.validation.errors).toBeFalsy();
    });

    test('handles POST /pets and passes context', async () => {
      const res = await api.handleRequest({ method: 'POST', path: '/pets', headers });
      expect(res).toEqual({ operationId: 'createPet' });
      expect(dummyHandlers['createPet']).toBeCalled();

      const contextArg = dummyHandlers['createPet'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'post', path: '/pets', headers });
      expect(contextArg.operation.operationId).toEqual('createPet');
      expect(contextArg.validation.errors).toBeFalsy();
    });

    test('handles GET /pets/1 and passes context', async () => {
      const res = await api.handleRequest({ method: 'GET', path: '/pets/1', headers });
      expect(res).toEqual({ operationId: 'getPetById' });
      expect(dummyHandlers['getPetById']).toBeCalled();

      const contextArg = dummyHandlers['getPetById'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/pets/1', params: { id: '1' }, headers });
      expect(contextArg.operation.operationId).toEqual('getPetById');
      expect(contextArg.validation.errors).toBeFalsy();
    });

    test('handles PATCH /pets/1 and passes context', async () => {
      const res = await api.handleRequest({ method: 'PATCH', path: '/pets/1', headers });
      expect(res).toEqual({ operationId: 'updatePetById' });
      expect(dummyHandlers['updatePetById']).toBeCalled();

      const contextArg = dummyHandlers['updatePetById'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'patch', path: '/pets/1', params: { id: '1' }, headers });
      expect(contextArg.operation.operationId).toEqual('updatePetById');
      expect(contextArg.validation.errors).toBeFalsy();
    });

    test('handles a 404 for unregistered endpoint GET /humans and passes context', async () => {
      const res = await api.handleRequest({ method: 'GET', path: '/humans', headers });
      expect(res).toEqual({ operationId: 'notFound' });

      const contextArg = dummyHandlers['notFound'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/humans', headers });
      expect(contextArg.operation).toBeFalsy();
    });

    test('handles a 501 for not implemented endpoint DELETE /pets/1 and passes context', async () => {
      const res = await api.handleRequest({ method: 'DELETE', path: '/pets/1', headers });
      expect(res).toEqual({ operationId: 'notImplemented' });
      expect(dummyHandlers['notImplemented']).toBeCalled();

      const contextArg = dummyHandlers['notImplemented'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'delete', path: '/pets/1', params: { id: '1' }, headers });
      expect(contextArg.operation.operationId).toEqual('deletePetById');
      expect(contextArg.validation.errors).toBeFalsy();
    });

    test('handles GET /pets/ with trailing slash and passes context', async () => {
      const res = await api.handleRequest({ method: 'GET', path: '/pets/', headers });
      expect(res).toEqual({ operationId: 'getPets' });
      expect(dummyHandlers['getPets']).toBeCalled();

      const contextArg = dummyHandlers['getPets'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/pets/', headers });
      expect(contextArg.operation.operationId).toEqual('getPets');
      expect(contextArg.validation.errors).toBeFalsy();
    });

    test('handles GET /pets/?limit=10 with query string and passes context', async () => {
      const res = await api.handleRequest({ method: 'GET', path: '/pets/?limit=10', headers });
      expect(res).toEqual({ operationId: 'getPets' });
      expect(dummyHandlers['getPets']).toBeCalled();

      const contextArg = dummyHandlers['getPets'].mock.calls.slice(-1)[0][0];
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/pets/', query: { limit: '10' }, headers });
      expect(contextArg.operation.operationId).toEqual('getPets');
      expect(contextArg.validation.errors).toBeFalsy();
    });
  });

  describe('.handleRequest postResponseHandler', () => {
    const dummyHandlers: { [operationId: string]: jest.Mock<any> } = {};
    const dummyHandler = (operationId: string) => (dummyHandlers[operationId] = jest.fn(() => ({ operationId })));
    const api = new OpenAPIBackend({
      definition,
      handlers: {
        apiRoot: dummyHandler('apiRoot'),
        getPets: dummyHandler('getPets'),
        getPetById: dummyHandler('getPetById'),
        createPet: dummyHandler('createPet'),
        updatePetById: dummyHandler('updatePetById'),
        notImplemented: dummyHandler('notImplemented'),
        notFound: dummyHandler('notFound'),
      },
    });
    beforeAll(() => api.init());

    test('handles GET / and passes response to postResponseHandler', async () => {
      const postResponseHandler = jest.fn((c: Context) => c && c.response);
      api.register({ postResponseHandler });

      const res = await api.handleRequest({ method: 'GET', path: '/', headers });
      expect(dummyHandlers['apiRoot']).toBeCalled();
      expect(postResponseHandler).toBeCalled();
      expect(res).toEqual({ operationId: 'apiRoot' });

      const contextArg = postResponseHandler.mock.calls.slice(-1)[0][0] as Context;
      expect(contextArg.response).toMatchObject({ operationId: 'apiRoot' });
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/', headers });
    });

    test('handles GET /pets and passes response to postResponseHandler', async () => {
      const postResponseHandler = jest.fn((c: Context) => c && c.response);
      api.register({ postResponseHandler });

      const res = await api.handleRequest({ method: 'GET', path: '/pets', headers });
      expect(dummyHandlers['getPets']).toBeCalled();
      expect(postResponseHandler).toBeCalled();
      expect(res).toEqual({ operationId: 'getPets' });

      const contextArg = postResponseHandler.mock.calls.slice(-1)[0][0] as Context;
      expect(contextArg.response).toMatchObject({ operationId: 'getPets' });
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/pets', headers });
    });

    test('handles GET /pets and allows postResponseHandler to intercept response', async () => {
      const postResponseHandler = jest.fn((_ctx) => ({ you: 'have been intercepted' }));
      api.register({ postResponseHandler });

      const res = await api.handleRequest({ method: 'GET', path: '/pets', headers });
      expect(dummyHandlers['getPets']).toBeCalled();
      expect(postResponseHandler).toBeCalled();
      expect(res).toEqual({ you: 'have been intercepted' });

      const contextArg = postResponseHandler.mock.calls.slice(-1)[0][0];
      expect(contextArg.response).toMatchObject({ operationId: 'getPets' });
      expect(contextArg.request).toMatchObject({ method: 'get', path: '/pets', headers });
    });
  });
});
