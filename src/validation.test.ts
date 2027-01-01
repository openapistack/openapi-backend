import Ajv from 'ajv';
import { OpenAPIRouter, OpenAPIValidator } from './index';
import { OpenAPIV3_1 } from 'openapi-types';
import { SchemaLike } from 'mock-json-schema';
import { SetMatchType } from './backend';
import * as path from 'path';
import { dereference } from './refparser';

const testsDir = path.join(__dirname, '..', '__tests__');
const circularRefPath = path.join(testsDir, 'resources', 'refs.openapi.json');

const headers = { accept: 'application/json' };

const meta: OpenAPIV3_1.Document = {
  openapi: '3.1.0',
  info: {
    title: 'api',
    version: '1.0.0',
  },
  paths: {},
};

const validBTree = {
  left: {
    left: null,
    right: null,
    value: 0,
  },
  right: {
    left: null,
    right: {
      left: null,
      right: null,
      value: 3,
    },
    value: 2,
  },
  value: 1,
};
const invalidBTree = {
  left: null,
  right: null,
  value: 'not a number',
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let circularRefDefinition: any;
beforeAll(async () => {
  circularRefDefinition = await dereference(circularRefPath);
});

describe.each([{}, { lazyCompileValidators: true }])('OpenAPIValidator with opts %j', (constructorOpts) => {
  describe('.validateRequest', () => {
    describe('path params in path base object', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets/{id}': {
              get: {
                operationId: 'getPetById',
                responses: { 200: { description: 'ok' } },
              },
              delete: {
                operationId: 'deletePetById',
                responses: { 200: { description: 'ok' } },
              },
              parameters: [
                {
                  name: 'id',
                  in: 'path',
                  required: true,
                  schema: {
                    type: 'integer',
                    minimum: 0,
                  },
                },
              ],
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets/1', async () => {
        const valid = validator.validateRequest({ path: '/pets/1', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets/NaN', async () => {
        const valid = validator.validateRequest({ path: '/pets/NaN', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for GET /pets/1.1', async () => {
        const valid = validator.validateRequest({ path: '/pets/1.1', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for GET /pets/-1', async () => {
        const valid = validator.validateRequest({ path: '/pets/-1', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('passes validation for DELETE /pets/1', async () => {
        const valid = validator.validateRequest({ path: '/pets/1', method: 'delete', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for DELETE /pets/NaN', async () => {
        const valid = validator.validateRequest({ path: '/pets/NaN', method: 'delete', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for DELETE /pets/1.1', async () => {
        const valid = validator.validateRequest({ path: '/pets/1.1', method: 'delete', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for DELETE /pets/-1', async () => {
        const valid = validator.validateRequest({ path: '/pets/-1', method: 'delete', headers });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('path params in operation object', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets/{id}': {
              get: {
                operationId: 'getPetById',
                responses: { 200: { description: 'ok' } },
                parameters: [
                  {
                    name: 'id',
                    in: 'path',
                    required: true,
                    schema: {
                      type: 'integer',
                      minimum: 0,
                    },
                  },
                ],
              },
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets/1', async () => {
        const valid = validator.validateRequest({ path: '/pets/1', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets/NaN', async () => {
        const valid = validator.validateRequest({ path: '/pets/NaN', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('path params with custom apiRoot', () => {
      const definition: OpenAPIV3_1.Document = {
        ...meta,
        paths: {
          '/pets/{id}': {
            get: {
              operationId: 'getPetById',
              responses: { 200: { description: 'ok' } },
              parameters: [
                {
                  name: 'id',
                  in: 'path',
                  required: true,
                  schema: {
                    type: 'integer',
                    minimum: 0,
                  },
                },
              ],
            },
          },
        },
      };

      const validator = new OpenAPIValidator({
        definition,
        router: new OpenAPIRouter({ definition, apiRoot: '/v1' }),
        ...constructorOpts,
      });

      test('passes validation for GET /v1/pets/1', async () => {
        const valid = validator.validateRequest({ path: '/v1/pets/1', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });
    });

    describe('query params in path base object', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets': {
              get: {
                operationId: 'getPets',
                responses: { 200: { description: 'ok' } },
              },
              parameters: [
                {
                  name: 'limit',
                  in: 'query',
                  schema: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 100,
                  },
                },
                {
                  name: 'offset',
                  in: 'query',
                  schema: {
                    type: 'integer',
                    minimum: 0,
                  },
                },
              ],
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets', async () => {
        const valid = validator.validateRequest({ path: '/pets', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?limit=10', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=10', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?offset=10', async () => {
        const valid = validator.validateRequest({ path: '/pets?offset=10', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?limit=10&offset=10', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=10&offset=10', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets?limit=NaN', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=NaN', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for GET /pets?limit=-1', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=-1', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for GET /pets?limit=999999999', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=999999999', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for GET /pets?unknownparam=1', async () => {
        const valid = validator.validateRequest({ path: '/pets?unknownparam=1', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('path base object params overridden by the operation', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets': {
              get: {
                operationId: 'getPets',
                responses: { 200: { description: 'ok' } },
                parameters: [
                  { name: 'limit', in: 'query', required: false, schema: { type: 'integer', maximum: 100 } },
                  { name: 'x-version', in: 'header', schema: { type: 'string', enum: ['2'] } },
                ],
              },
              parameters: [
                { name: 'limit', in: 'query', required: true, schema: { type: 'integer', maximum: 10 } },
                { name: 'X-Version', in: 'header', required: true, schema: { type: 'string', enum: ['1'] } },
              ],
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets without the overridden required params', async () => {
        const valid = validator.validateRequest({ path: '/pets', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?limit=50 with the operation schema', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=50', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for the header with the operation schema', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'get',
          headers: { ...headers, 'x-version': '2' },
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets?limit=101', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=101', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('query params with content application/json', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets': {
              get: {
                operationId: 'getPets',
                responses: { 200: { description: 'ok' } },
                parameters: [
                  {
                    name: 'filter',
                    in: 'query',
                    content: {
                      'application/json': {
                        schema: {
                          type: 'object',
                          properties: {
                            age: { type: 'integer' },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets?filter={"age":4}', async () => {
        const valid = validator.validateRequest({
          path: `/pets?filter=${encodeURIComponent('{"age":4}')}`,
          method: 'get',
          headers,
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation with a parse error for GET /pets?filter={bad', async () => {
        const valid = validator.validateRequest({ path: '/pets?filter={bad', method: 'get', headers });
        expect(valid.valid).toBe(false);
        expect(valid.errors && valid.errors[0].keyword).toBe('parse');
        expect(valid.errors && valid.errors[0].instancePath).toBe('/query/filter');
      });

      test('fails validation with a parse error when query is given as an object', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'get',
          headers,
          query: { filter: '{bad' },
        });
        expect(valid.valid).toBe(false);
        expect(valid.errors && valid.errors[0].keyword).toBe('parse');
      });
    });

    describe('query params in operation object', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets': {
              get: {
                operationId: 'getPets',
                responses: { 200: { description: 'ok' } },
                parameters: [
                  {
                    name: 'q',
                    in: 'query',
                    schema: {
                      type: 'array',
                      items: {
                        type: 'string',
                      },
                    },
                  },
                  {
                    name: 'limit',
                    in: 'query',
                    schema: {
                      type: 'integer',
                      minimum: 1,
                      maximum: 100,
                    },
                  },
                ],
              },
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets?limit=10', async () => {
        const valid = validator.validateRequest({ path: '/pets?limit=10', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets?limit=10&limit=20', async () => {
        const valid = validator.validateRequest({ path: '/pets?unknownparam=1', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('passes validation for GET /pets?q=search', async () => {
        const valid = validator.validateRequest({ path: '/pets?q=search', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?q=search1&q=search2', async () => {
        const valid = validator.validateRequest({ path: '/pets?q=search1&q=search2', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?q[]=search1&q[]=search2', async () => {
        const valid = validator.validateRequest({ path: '/pets?q[]=search1&q[]=search2', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?q[0]=search1&q[1]=search2', async () => {
        const valid = validator.validateRequest({ path: '/pets?q[0]=search1&q[1]=search2', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets?unknownparam=1', async () => {
        const valid = validator.validateRequest({ path: '/pets?unknownparam=1', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('passes validation for free-form query parameters', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets': {
              get: {
                operationId: 'getPetById',
                responses: { 200: { description: 'ok' } },
                parameters: [
                  {
                    name: 'freeFormInteger',
                    in: 'query',
                    schema: {
                      type: 'object',
                      // Sets additionalProperties to the schema of the desired free-form query parameters.
                      additionalProperties: {
                        type: 'integer',
                      },
                    },
                    style: 'form',
                  },
                  {
                    name: 'freeFormNumber',
                    in: 'query',
                    schema: {
                      type: 'object',
                      // Sets additionalProperties to the schema of the desired free-form query parameters.
                      additionalProperties: {
                        type: 'number',
                      },
                    },
                    style: 'form',
                  },
                ],
              },
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for free-form schema of integer', async () => {
        const valid = validator.validateRequest({ path: '/pets?arbitraryKeyInteger=4', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });
      test('passes validation for free-form schema of number', async () => {
        const valid = validator.validateRequest({ path: '/pets?arbitraryKeyNumber=4.7', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });
      test(`fails validation for free-form value that's not one of the specified schemas`, async () => {
        const valid = validator.validateRequest({ path: '/pets?arbitraryKeyString=string', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('headers', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/secret': {
              get: {
                operationId: 'secretWithApiKey',
                responses: { 200: { description: 'ok' } },
              },
              parameters: [
                {
                  name: 'X-Api-Key',
                  in: 'header',
                  schema: {
                    type: 'string',
                    pattern: '^[A-Za-z0-9]{8,16}$',
                  },
                  required: true,
                },
              ],
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /secret, x-api-key:abcd0123', async () => {
        const valid = validator.validateRequest({
          path: '/secret',
          method: 'get',
          headers: { ...headers, 'x-api-key': 'abcd0123' },
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /secret, x-api-key:123', async () => {
        const valid = validator.validateRequest({
          path: '/secret',
          method: 'get',
          headers: { ...headers, 'x-api-key': '123' },
        });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for GET /secret, x-api-key:äääöööååå', async () => {
        const valid = validator.validateRequest({
          path: '/secret',
          method: 'get',
          headers: { ...headers, 'x-api-key': 'äääöööååå' },
        });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('array path and header params', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets/{ids}': {
              get: {
                operationId: 'getPetsByIds',
                responses: { 200: { description: 'ok' } },
                parameters: [
                  {
                    name: 'ids',
                    in: 'path',
                    required: true,
                    schema: { type: 'array', items: { type: 'integer' } },
                  },
                  {
                    name: 'X-Tags',
                    in: 'header',
                    schema: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
                  },
                ],
              },
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets/1,2,3', async () => {
        const valid = validator.validateRequest({ path: '/pets/1,2,3', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets/1', async () => {
        const valid = validator.validateRequest({ path: '/pets/1', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets/1,x', async () => {
        const valid = validator.validateRequest({ path: '/pets/1,x', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('passes validation for GET /pets/1, x-tags:a,b', async () => {
        const valid = validator.validateRequest({
          path: '/pets/1',
          method: 'get',
          headers: { ...headers, 'x-tags': 'a, b' },
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets/1, x-tags:a,c', async () => {
        const valid = validator.validateRequest({
          path: '/pets/1',
          method: 'get',
          headers: { ...headers, 'x-tags': 'a,c' },
        });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('request payloads with a recursive schema that has required properties', () => {
      const validateComment = (commentSchema: SchemaLike, body: unknown) => {
        const validator = new OpenAPIValidator({
          definition: {
            ...meta,
            paths: {
              '/comments': {
                post: {
                  operationId: 'createComment',
                  responses: { 200: { description: 'ok' } },
                  requestBody: { content: { 'application/json': { schema: commentSchema } } },
                },
              },
            },
          },
          ...constructorOpts,
        });
        return validator.validateRequest({ path: '/comments', method: 'post', headers, body });
      };

      // same shape as a dereferenced `replyTo: { $ref: '#/components/schemas/Comment' }`
      const commentSchema: SchemaLike = {
        type: 'object',
        required: ['text', 'image'],
        properties: { text: { type: 'string' }, image: { type: 'string', format: 'binary' } },
      };
      commentSchema.properties.replyTo = commentSchema;

      // same shape as a dereferenced `allOf: [{ $ref: '#/components/schemas/Comment' }]` inside of Comment
      const extendedSchema: SchemaLike = {
        type: 'object',
        required: ['text'],
        properties: { text: { type: 'string' } },
      };
      extendedSchema.properties.replyTo = {
        required: ['author'],
        allOf: [
          extendedSchema,
          { type: 'object', required: ['image'], properties: { image: { type: 'string', format: 'binary' } } },
        ],
      };

      test('passes validation when the nested object is valid', async () => {
        const valid = validateComment(commentSchema, { text: 'second', replyTo: { text: 'first' } });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation when the nested object misses a required property', async () => {
        const valid = validateComment(commentSchema, { text: 'second', replyTo: {} });
        expect(valid.errors).toHaveLength(1);
        expect(valid.errors?.[0]?.instancePath).toBe('/requestBody/replyTo');
        expect(valid.errors?.[0]?.params?.missingProperty).toBe('text');
      });

      test('validates a schema that contains itself in allOf', async () => {
        const valid = validateComment(extendedSchema, { text: 'second', replyTo: { text: 'first' } });
        expect(valid.errors).toHaveLength(1);
        expect(valid.errors?.[0]?.params?.missingProperty).toBe('author');
      });
    });

    describe('spaceDelimited and pipeDelimited query params without explode', () => {
      const validator = new OpenAPIValidator({
        definition: {
          ...meta,
          paths: {
            '/pets': {
              get: {
                operationId: 'getPets',
                responses: { 200: { description: 'ok' } },
                parameters: [
                  {
                    name: 'ids',
                    in: 'query',
                    style: 'pipeDelimited',
                    schema: { type: 'array', items: { type: 'integer' } },
                  },
                  {
                    name: 'tags',
                    in: 'query',
                    style: 'spaceDelimited',
                    schema: { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c,d'] } },
                  },
                ],
              },
            },
          },
        },
        ...constructorOpts,
      });

      test('passes validation for GET /pets?ids=1|2|3', async () => {
        const valid = validator.validateRequest({ path: '/pets?ids=1|2|3', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?tags=a%20b', async () => {
        const valid = validator.validateRequest({ path: '/pets?tags=a%20b', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?tags=c,d%20a', async () => {
        const valid = validator.validateRequest({ path: '/pets?tags=c,d%20a', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for GET /pets?ids=1&ids=2', async () => {
        const valid = validator.validateRequest({ path: '/pets?ids=1&ids=2', method: 'get', headers });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for GET /pets?ids=1|x', async () => {
        const valid = validator.validateRequest({ path: '/pets?ids=1|x', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for GET /pets?tags=a%20c', async () => {
        const valid = validator.validateRequest({ path: '/pets?tags=a%20c', method: 'get', headers });
        expect(valid.errors).toHaveLength(1);
      });
    });

    describe('request payloads', () => {
      let validator: OpenAPIValidator;
      const petSchema: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: {
            type: 'string',
          },
          age: {
            type: ['integer', 'null'],
          },
          unknownValue: {}, // this property should accept `any` value, including null
        },
        required: ['name'],
      };
      const petScheduleSchema: OpenAPIV3_1.SchemaObject = {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: {
            type: 'string',
          },
          file: {
            type: 'string',
            format: 'binary',
          },
        },
        required: ['title', 'file'],
      };
      beforeAll(() => {
        validator = new OpenAPIValidator({
          definition: {
            ...meta,
            paths: {
              '/pets': {
                post: {
                  operationId: 'createPet',
                  responses: { 200: { description: 'ok' } },
                  requestBody: {
                    required: true,
                    content: {
                      'application/json': {
                        schema: petSchema,
                      },
                    },
                  },
                },
                put: {
                  operationId: 'replacePet',
                  responses: { 200: { description: 'ok' } },
                  requestBody: {
                    content: {
                      'application/json': {
                        schema: petSchema,
                      },
                      'application/xml': {
                        example: '<Pet><name>string</name></Pet>',
                      },
                    },
                  },
                },
              },
              '/pets/optional': {
                post: {
                  operationId: 'createOptionalPet',
                  responses: { 200: { description: 'ok' } },
                  requestBody: {
                    content: {
                      'application/json': {
                        schema: petSchema,
                      },
                    },
                  },
                },
              },
              '/pets/schedule': {
                post: {
                  operationId: 'createPetSchedule',
                  responses: { 200: { description: 'ok' } },
                  requestBody: {
                    content: {
                      'multipart/form-data': {
                        schema: petScheduleSchema,
                      },
                    },
                  },
                },
              },
              ...circularRefDefinition.paths,
            },
            ...constructorOpts,
          },
        });
      });

      test('passes validation for POST /pets with full object', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            name: 'Garfield',
            age: 40,
          },
        });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for POST /pets with name only', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            name: 'Garfield',
          },
        });
        expect(valid.errors).toBeFalsy();
      });

      test('passes validation for POST /trees with tree of numbers (recursive structure)', async () => {
        const valid = validator.validateRequest({
          path: '/trees',
          method: 'post',
          headers,
          body: validBTree,
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for POST /trees with tree of strings (recursive structure)', async () => {
        const valid = validator.validateRequest({
          path: '/trees',
          method: 'post',
          headers,
          body: invalidBTree,
        });
        expect(valid.errors).toHaveLength(1);
      });

      test('passes validation for POST /pets with nullable age', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            name: 'Garfield',
            age: null,
          },
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for POST /pets with age only', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            age: 40,
          },
        });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for POST /pets with additional property', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            name: 'Garfield',
            hello: 'world',
          },
        });
        expect(valid.errors).toHaveLength(1);
      });

      test('fails validation for POST /pets with empty payload', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
        });
        expect(valid.errors).toHaveLength(1);
      });

      test('passes validation with an omitted optional request body', async () => {
        const valid = validator.validateRequest({
          path: '/pets/optional',
          method: 'post',
          headers,
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for non-json data when the only media type defined is application/json', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          body: '<XML>',
          headers,
        });
        expect(valid.errors).toHaveLength(2);
        expect(valid.errors && valid.errors[0].keyword).toBe('parse');
      });

      test('allows non-json data when application/json is not the only allowed media type', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'put',
          body: '<XML>',
          headers,
        });
        expect(valid.errors).toBeFalsy();
      });

      test('validates a non-json body sent as application/json with a charset parameter', async () => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'put',
          body: '<XML>',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
        expect(valid.valid).toBe(false);
        expect(valid.errors).toHaveLength(1);
      });

      test('passes validation for PUT /pets with multipart/form-data', async () => {
        const valid = validator.validateRequest({
          path: '/pets/schedule',
          method: 'post',
          body: {
            title: 'Garfield Schedule',
          },
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        });

        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for PUT /pets with multipart/form-data and missing required field', async () => {
        const valid = validator.validateRequest({
          path: '/pets/schedule',
          method: 'post',
          body: {
            ages: [1, 2, 3],
          },
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        });

        expect(valid.errors).toHaveLength(1);
        expect(valid.errors?.[0]?.params?.missingProperty).toBe('title');
      });

      test.each([
        ['something'], // string
        [123], // number
        [{ hello: 'world' }], // object
        [['1', '2']], // array
        [null], // null
      ])('allows %s, when schema is an empty object', (unknownValue: unknown) => {
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'put',
          headers,
          body: {
            name: 'Garfield',
            unknownValue,
          },
        });
        expect(valid.errors).toBeFalsy();
      });
    });
  });

  describe('.validateResponse', () => {
    const petSchema: SchemaLike = {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: {
          type: 'string',
        },
        age: {
          type: 'integer',
        },
      },
      required: ['name'],
    };

    const validator = new OpenAPIValidator({
      definition: {
        ...meta,
        paths: {
          '/pets': {
            get: {
              operationId: 'listPets',
              responses: {
                200: {
                  description: 'list of pets',
                  content: {
                    'application/json': {
                      schema: {
                        type: 'array',
                        items: petSchema,
                      },
                    },
                  },
                },
              },
            },
            post: {
              operationId: 'createPet',
              responses: {
                201: {
                  description: 'created pet',
                },
                202: {
                  description: 'forbidden response',
                  // @ts-expect-error openapi-types omits boolean schemas supported in OpenAPI 3.1.
                  content: { 'application/json': { schema: false } },
                },
                203: {
                  description: 'unconstrained response',
                  // @ts-expect-error openapi-types omits boolean schemas supported in OpenAPI 3.1.
                  content: { 'application/json': { schema: true } },
                },
              },
            },
          },
          '/pets/{id}': {
            get: {
              operationId: 'getPetById',
              responses: {
                200: {
                  description: 'a pet',
                  content: {
                    'application/json': {
                      schema: petSchema,
                    },
                  },
                },
                404: {
                  description: 'pet not found',
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        properties: {
                          err: { type: 'string' },
                        },
                        required: ['err'],
                      },
                    },
                  },
                },
              },
            },
            delete: {
              operationId: 'deletePetById',
              responses: {
                204: {
                  description: 'a pet',
                },
                default: {
                  description: 'pet not found',
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        properties: {
                          err: { type: 'string' },
                        },
                        required: ['err'],
                      },
                    },
                  },
                },
              },
            },
            parameters: [
              {
                name: 'id',
                in: 'path',
                required: true,
                schema: {
                  type: 'integer',
                  minimum: 0,
                },
              },
            ],
          },
        },
      },
      ...constructorOpts,
    });

    test('strict response validation respects boolean JSON schemas', () => {
      for (const body of [null, 0, false, '', {}]) {
        expect(validator.validateResponse(body, 'createPet', 202, { strict: true }).valid).toBe(false);
        expect(validator.validateResponse(body, 'createPet', 203, { strict: true }).valid).toBe(true);
      }
    });

    test('passes validation with valid 200 response object and operationId getPetById', async () => {
      const valid = validator.validateResponse(
        {
          name: 'Garfield',
          age: 30,
        },
        'getPetById',
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid 200 response object and operation object for getPetById', async () => {
      const valid = validator.validateResponse(
        {
          name: 'Garfield',
          age: 30,
        },
        {
          method: 'get',
          path: '/pets/{id}',
          operationId: 'getPetById',
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid 404 response object and operationId getPetById', async () => {
      const valid = validator.validateResponse(
        {
          err: 'pet not found',
        },
        'getPetById',
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid response array and operationId listPets', async () => {
      const valid = validator.validateResponse(
        [
          {
            name: 'Garfield',
            age: 30,
          },
          {
            name: 'Odie',
            age: 2,
          },
        ],
        'listPets',
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with an invalid response object', async () => {
      const valid = validator.validateResponse(
        {
          unknown: 'property',
        },
        'getPetById',
      );
      expect(valid.errors).toBeTruthy();
    });

    test('fails validation with a missing response object', async () => {
      const valid = validator.validateResponse(null, 'getPetById');
      expect(valid.errors).toBeTruthy();
    });

    test('passes validation for an operation with no response schemas', async () => {
      const valid = validator.validateResponse({}, 'createPet');
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid 200 response object and operationId getPetById', async () => {
      const valid = validator.validateResponse(
        {
          name: 'Garfield',
          age: 30,
        },
        'getPetById',
        200,
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with valid 404 response object and operationId getPetById', async () => {
      const valid = validator.validateResponse(
        {
          name: 'Garfield',
          age: 30,
        },
        'getPetById',
        404,
      );
      expect(valid.errors).toBeTruthy();
    });

    test('passes validation with valid 200 response object and operation object for getPetById', async () => {
      const valid = validator.validateResponse(
        {
          name: 'Garfield',
          age: 30,
        },
        {
          method: 'get',
          path: '/pets/{id}',
          operationId: 'getPetById',
        },
        200,
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with valid 404 response object and operation object for getPetById', async () => {
      const valid = validator.validateResponse(
        {
          name: 'Garfield',
          age: 30,
        },
        {
          method: 'get',
          path: '/pets/{id}',
          operationId: 'getPetById',
        },
        404,
      );
      expect(valid.errors).toBeTruthy();
    });

    test('passes validation with valid 404 response object and operationId getPetById', async () => {
      const valid = validator.validateResponse(
        {
          err: 'pet not found',
        },
        'getPetById',
        404,
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with valid 200 response object and operationId getPetById', async () => {
      const valid = validator.validateResponse(
        {
          err: 'pet not found',
        },
        'getPetById',
        200,
      );
      expect(valid.errors).toBeTruthy();
    });

    test('passes validation with valid 204 containing no body when there is a default response', async () => {
      const valid = validator.validateResponse(
        null,
        {
          method: 'delete',
          path: '/pets/{id}',
          operationId: 'deletePetById',
        },
        204,
      );
      expect(valid.errors).toBeFalsy();
    });
  });

  describe('.validateResponseHeaders', () => {
    const validator = new OpenAPIValidator({
      definition: {
        ...meta,
        paths: {
          '/pets': {
            get: {
              operationId: 'listPets',
              responses: {
                200: {
                  description: 'list of pets',
                  headers: {
                    'X-Integer': {
                      description: 'A header with an Integer',
                      required: true,
                      schema: {
                        type: 'integer',
                      },
                    },
                    'X-String': {
                      description: 'The number of remaining requests in the current period',
                      required: true,
                      schema: {
                        type: 'string',
                      },
                    },
                    'X-Boolean': {
                      description: 'The number of seconds left in the current period',
                      required: true,
                      schema: {
                        type: 'boolean',
                      },
                    },
                  },
                },
                202: {
                  description: 'mixed required and optional headers',
                  headers: {
                    'X-Required': {
                      required: true,
                      schema: { type: 'integer' },
                    },
                    'X-Optional': {
                      required: false,
                      schema: { type: 'integer' },
                    },
                    'X-Omitted': {
                      schema: { type: 'string', pattern: '^ok$' },
                    },
                  },
                },
                203: {
                  description: 'required header without a schema',
                  headers: {
                    'X-No-Schema': { required: true },
                  },
                },
                '2XX': {
                  description: 'list of pets',
                  headers: {
                    'X-Other-Integer': {
                      description: 'A header with an Integer',
                      required: true,
                      schema: {
                        type: 'integer',
                      },
                    },
                    'X-Other-String': {
                      description: 'The number of remaining requests in the current period',
                      required: true,
                      schema: {
                        type: 'string',
                      },
                    },
                    'X-Other-Boolean': {
                      description: 'The number of seconds left in the current period',
                      required: false,
                      schema: {
                        type: 'boolean',
                      },
                    },
                  },
                },
              },
            },
            post: {
              operationId: 'createPet',
              responses: {
                201: {
                  description: 'created pet',
                  headers: {
                    'X-Integer': {
                      description: 'A header with an Integer',
                      required: true,
                      schema: {
                        type: 'integer',
                      },
                    },
                    'X-String': {
                      description: 'The number of remaining requests in the current period',
                      required: true,
                      schema: {
                        type: 'string',
                      },
                    },
                    'X-Boolean': {
                      description: 'The number of seconds left in the current period',
                      required: true,
                      schema: {
                        type: 'boolean',
                      },
                    },
                  },
                },
                default: {
                  description: 'created pet',
                  headers: {
                    'X-Other-Integer': {
                      description: 'A header with an Integer',
                      required: true,
                      schema: {
                        type: 'integer',
                      },
                    },
                    'X-Other-String': {
                      description: 'The number of remaining requests in the current period',
                      required: true,
                      schema: {
                        type: 'string',
                      },
                    },
                    'X-Other-Boolean': {
                      description: 'The number of seconds left in the current period',
                      required: true,
                      schema: {
                        type: 'boolean',
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      ...constructorOpts,
    });

    test.each([SetMatchType.Superset, SetMatchType.Exact])(
      'requires only required:true headers with %s',
      (setMatchType) => {
        expect(
          validator.validateResponseHeaders({ 'X-REQUIRED': '42' }, 'listPets', {
            statusCode: 202,
            setMatchType,
          }).valid,
        ).toBe(true);
        const missing = validator.validateResponseHeaders({ 'x-optional': '42' }, 'listPets', {
          statusCode: 202,
          setMatchType,
        });
        expect(missing.valid).toBe(false);
        expect(missing.errors).toEqual(expect.arrayContaining([expect.objectContaining({ keyword: 'required' })]));
      },
    );

    test.each(Object.values(SetMatchType))('validates present optional headers with %s', (setMatchType) => {
      const valid = validator.validateResponseHeaders(
        { 'x-required': '42', 'X-OPTIONAL': '7', 'X-Omitted': 'ok' },
        'listPets',
        { statusCode: 202, setMatchType },
      );
      expect(valid.valid).toBe(true);

      for (const optionalHeader of ['X-OPTIONAL', 'X-Omitted']) {
        const invalid = validator.validateResponseHeaders(
          { 'x-required': '42', [optionalHeader]: optionalHeader === 'X-Omitted' ? 'wrong' : 'not-an-integer' },
          'listPets',
          { statusCode: 202, setMatchType },
        );
        expect(invalid.valid).toBe(false);
      }
    });

    test.each([SetMatchType.Any, SetMatchType.Subset])('allows missing required headers with %s', (setMatchType) => {
      expect(validator.validateResponseHeaders({}, 'listPets', { statusCode: 202, setMatchType }).valid).toBe(true);
    });

    test('allows extras in Superset and Any but rejects them in Exact and Subset', () => {
      for (const setMatchType of [SetMatchType.Superset, SetMatchType.Any]) {
        expect(
          validator.validateResponseHeaders({ 'x-required': '42', 'X-Extra': 'value' }, 'listPets', {
            statusCode: 202,
            setMatchType,
          }).valid,
        ).toBe(true);
      }
      for (const setMatchType of [SetMatchType.Exact, SetMatchType.Subset]) {
        expect(
          validator.validateResponseHeaders({ 'x-required': '42', 'X-Extra': 'value' }, 'listPets', {
            statusCode: 202,
            setMatchType,
          }).valid,
        ).toBe(false);
      }
    });

    test('requires declared headers without schemas and accepts them in Exact', () => {
      expect(
        validator.validateResponseHeaders({}, 'listPets', { statusCode: 203, setMatchType: SetMatchType.Exact }).valid,
      ).toBe(false);
      expect(
        validator.validateResponseHeaders({ 'x-NO-schema': 'value' }, 'listPets', {
          statusCode: 203,
          setMatchType: SetMatchType.Exact,
        }).valid,
      ).toBe(true);
    });

    test('uses the pattern status fallback for required and optional headers', () => {
      expect(
        validator.validateResponseHeaders({}, 'listPets', { statusCode: 205, setMatchType: SetMatchType.Exact }).valid,
      ).toBe(false);
      expect(
        validator.validateResponseHeaders({ 'X-OTHER-INTEGER': '42', 'X-Other-String': 'ok' }, 'listPets', {
          statusCode: 205,
          setMatchType: SetMatchType.Exact,
        }).valid,
      ).toBe(true);
      expect(
        validator.validateResponseHeaders(
          { 'X-OTHER-INTEGER': '42', 'X-Other-String': 'ok', 'X-OTHER-BOOLEAN': 'invalid' },
          'listPets',
          { statusCode: 205, setMatchType: SetMatchType.Exact },
        ).valid,
      ).toBe(false);
    });

    test('passes validation with valid header object and operationId listPets, no options', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': 42,
          'X-String': '42',
          'X-Boolean': true,
        },
        'listPets',
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid header object and operationId listPets', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': 42,
          'X-String': '42',
          'X-Boolean': true,
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid header object, operationId listPets and no statusCode', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': 42,
          'X-String': '42',
          'X-Boolean': true,
        },
        'listPets',
        {
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid header object and operationId createPet', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': 42,
          'X-String': '42',
          'X-Boolean': true,
        },
        'createPet',
        {
          statusCode: 201,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with valid header object after coercion and operationId listPets', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': '42',
          'X-String': 42,
          'X-Boolean': 'true',
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation when fallback to default', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Other-Integer': '42',
          'X-Other-String': 42,
          'X-Other-Boolean': 'true',
        },
        'createPet',
        {
          statusCode: 404,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('passes validation with additional headers and setMatchType is superset', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': '42',
          'X-String': 42,
          'X-Boolean': 'true',
          'X-Other': 'false',
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Superset,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with missing headers and setMatchType is superset', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': '42',
          'X-String': 42,
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Superset,
        },
      );
      expect(valid.errors).toBeTruthy();
    });

    test('passes validation with missing headers and setMatchType is subset', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': '42',
          'X-String': 42,
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Subset,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with additional headers and setMatchType is subset', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': '42',
          'X-String': 42,
          'X-Boolean': 'true',
          'X-Other': 'false',
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Subset,
        },
      );
      expect(valid.errors).toBeTruthy();
    });

    test('passes validation with any header set and setMatchType is any', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Integer': '42',
          'X-String': 42,
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Any,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with an invalid response object', async () => {
      const valid = validator.validateResponseHeaders(
        {
          unknown: 'property',
        },
        'listPets',
        {
          statusCode: 200,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeTruthy();
    });

    test('fails validation with a missing response object', async () => {
      const valid = validator.validateResponseHeaders(null, 'listPets', {
        statusCode: 200,
        setMatchType: SetMatchType.Exact,
      });
      expect(valid.errors).toBeTruthy();
    });

    test('passes validation with a res code handler fallback', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-Other-Integer': '42',
          'X-Other-String': 42,
          'X-Other-Boolean': 'true',
        },
        'listPets',
        {
          statusCode: 205,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('throw an error when passing SetMatchType', async () => {
      expect(() => {
        validator.validateResponseHeaders(
          {
            'X-Other-Integer': '42',
            'X-Other-String': 42,
            'X-Other-Boolean': 'true',
          },
          'listPets',
          {
            statusCode: 205,
            setMatchType: 'error' as SetMatchType,
          },
        );
      }).toThrow();
    });

    test('passes validation with header case not matching the spec', async () => {
      const valid = validator.validateResponseHeaders(
        {
          'X-OtHer-InTeger': '42',
          'x-other-string': 42,
          'X-OTHER-BOOLEAN': 'true',
        },
        'listPets',
        {
          statusCode: 205,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeFalsy();
    });

    test('fails validation with header separators omitted', async () => {
      const valid = validator.validateResponseHeaders(
        {
          xotherinteger: '42',
          xotherstring: 42,
          XOTHERBOOLEAN: 'true',
        },
        'listPets',
        {
          statusCode: 205,
          setMatchType: SetMatchType.Exact,
        },
      );
      expect(valid.errors).toBeTruthy();
    });
  });

  describe('OAS formats', () => {
    describe('in request', () => {
      const paths: OpenAPIV3_1.PathsObject = {
        '/pets': {
          post: {
            operationId: 'createPet',
            responses: { 201: { description: 'ok' } },
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      int32: {
                        type: 'integer',
                        format: 'int32', // openapi specific format
                      },
                      int64: {
                        type: 'integer',
                        format: 'int64', // openapi specific format
                      },
                      float: {
                        type: 'number',
                        format: 'float', // openapi specific format
                      },
                      double: {
                        type: 'number',
                        format: 'double', // openapi specific format
                      },
                      byte: {
                        type: 'string',
                        format: 'byte', // openapi specific format
                      },
                      binary: {
                        type: 'string',
                        format: 'binary', // openapi specific format
                      },
                      password: {
                        type: 'string',
                        format: 'password', // openapi specific format
                      },
                    },
                  },
                },
              },
            },
          },
        },
      };

      test('default Ajv should not warn about OAS formats in requestBody', () => {
        const warn = console.warn;
        console.warn = jest.fn();
        const construct = () =>
          new OpenAPIValidator({
            definition: {
              ...meta,
              paths,
            },
            ...constructorOpts,
          });
        expect(construct()).toBeInstanceOf(OpenAPIValidator);
        expect(console.warn).not.toBeCalled();
        console.warn = warn; // reset console.warn
      });

      test('passes validation for POST /pets with full object using valid OAS formats', async () => {
        const validator = new OpenAPIValidator({
          definition: {
            ...meta,
            paths,
          },
          ...constructorOpts,
        });
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            int32: 32,
            int64: 64,
            float: 2.0,
            double: 2.0,
            byte: 'VGVzdA==',
            binary: 'BLOB',
            password: 'shhh',
          },
        });
        expect(valid.errors).toBeFalsy();
      });

      test('fails validation for POST /pets with invalid int32 property', async () => {
        const validator = new OpenAPIValidator({
          definition: {
            ...meta,
            paths,
          },
          ...constructorOpts,
        });
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            int32: Math.pow(2, 31),
          },
        });
        expect(valid.errors).toBeTruthy();
      });

      test('fails validation for POST /pets with invalid int64 property', async () => {
        const validator = new OpenAPIValidator({
          definition: {
            ...meta,
            paths,
          },
          ...constructorOpts,
        });
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            int64: Math.pow(2, 63),
          },
        });
        expect(valid.errors).toBeTruthy();
      });

      test('fails validation for POST /pets with invalid byte property', async () => {
        const validator = new OpenAPIValidator({
          definition: {
            ...meta,
            paths,
          },
          ...constructorOpts,
        });
        const valid = validator.validateRequest({
          path: '/pets',
          method: 'post',
          headers,
          body: {
            byte: 'NOT BASE64',
          },
        });
        expect(valid.errors).toBeTruthy();
      });
    });
  });
});

describe('OpenAPIValidator', () => {
  describe('customizeAjv', () => {
    describe('using custom formats', () => {
      const paths: OpenAPIV3_1.PathsObject = {
        '/pets/{id}': {
          get: {
            operationId: 'getPet',
            responses: { 200: { description: 'ok' } },
            parameters: [
              {
                name: 'id',
                in: 'path',
                required: true,
                schema: {
                  type: 'integer',
                  format: 'custom',
                },
              },
            ],
          },
        },
        '/pets': {
          get: {
            operationId: 'getPets',
            responses: {
              '200': {
                description: 'ok',
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        custom: {
                          type: 'integer',
                          format: 'custom',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          post: {
            operationId: 'createPet',
            responses: { 201: { description: 'ok' } },
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      custom: {
                        type: 'integer',
                        format: 'custom',
                      },
                    },
                  },
                },
              },
            },
          },
        },
      };

      test('customised Ajv should throw error for unknown formats in response', () => {
        const getPets = paths?.['/pets']?.get;
        const warn = console.warn;
        console.warn = jest.fn();
        const construct = () =>
          new OpenAPIValidator({
            definition: {
              ...meta,
              paths: {
                '/pets': { get: getPets },
              },
            },
            customizeAjv: () => new Ajv({ strict: true }),
          });
        expect(construct).toThrow();
        console.warn = warn; // reset console.warn
      });

      test('customised Ajv should ignore unknown formats in params', () => {
        const getPet = paths?.['/pets']?.get;
        const warn = console.warn;
        console.warn = jest.fn();
        const construct = () =>
          new OpenAPIValidator({
            definition: {
              ...meta,
              paths: {
                '/pets/{id}': { get: getPet },
              },
            },
            customizeAjv: (_ajv, ajvOpts) => new Ajv({ ...ajvOpts, formats: { custom: true } }),
          });
        expect(construct()).toBeInstanceOf(OpenAPIValidator);
        expect(console.warn).toBeCalledTimes(0);
        console.warn = warn; // reset console.warn
      });

      test('customised Ajv should warn about unknown formats in requestBody', () => {
        const createPet = paths?.['/pets']?.post;
        const warn = console.warn;
        console.warn = jest.fn();
        const construct = () =>
          new OpenAPIValidator({
            definition: {
              ...meta,
              paths: {
                '/pets': { post: createPet },
              },
            },
            customizeAjv: (_ajv, ajvOpts) => new Ajv({ ...ajvOpts }),
          });
        expect(construct()).toBeInstanceOf(OpenAPIValidator);
        expect(console.warn).toBeCalled();
        console.warn = warn; // reset console.warn
      });

      test('non-customised Ajv should warn about unknown formats', () => {
        const warn = console.warn;
        console.warn = jest.fn();
        const construct = () =>
          new OpenAPIValidator({
            definition: {
              ...meta,
              paths,
            },
          });
        expect(construct()).toBeInstanceOf(OpenAPIValidator);
        expect(console.warn).toBeCalled();
        console.warn = warn; // reset console.warn
      });
    });
  });

  describe('.compileSchema', () => {
    test('deep-copies shared non-cyclic objects instead of emitting $ref', () => {
      const sharedProperties = { foo: { type: 'string' } };
      const schema = {
        type: 'object',
        additionalProperties: false,
        required: ['first', 'second'],
        properties: {
          first: {
            type: 'object',
            additionalProperties: false,
            required: ['foo'],
            properties: sharedProperties,
          },
          second: {
            type: 'object',
            additionalProperties: false,
            required: ['foo'],
            properties: sharedProperties,
          },
        },
      };

      const validate = OpenAPIValidator.compileSchema(new Ajv({ strict: false }), schema);

      expect(validate({ first: { foo: 'a' }, second: { foo: 'b' } })).toBe(true);
      expect(validate({ first: { foo: 'a' }, second: { foo: 42 } })).toBe(false);
    });

    test('deep-copies shared non-cyclic arrays instead of emitting $ref', () => {
      const sharedRequired = ['foo'];
      const sharedAllOf = [{ type: 'object', properties: { foo: { type: 'string' } } }];
      const schema = {
        type: 'object',
        properties: {
          first: { type: 'object', required: sharedRequired, allOf: sharedAllOf },
          second: { type: 'object', required: sharedRequired, allOf: sharedAllOf },
        },
      };

      const validate = OpenAPIValidator.compileSchema(new Ajv({ strict: false }), schema);

      expect(validate({ first: { foo: 'a' }, second: { foo: 'b' } })).toBe(true);
      expect(validate({ first: { foo: 'a' }, second: {} })).toBe(false);
    });

    test('preserves shared schema objects with $id', () => {
      const shared = {
        $id: 'https://example.test/shared-schema',
        type: 'object',
        properties: { foo: { type: 'string' } },
      };
      const schema = {
        type: 'object',
        properties: { first: shared, second: shared },
      };

      expect(() => OpenAPIValidator.compileSchema(new Ajv({ strict: false }), schema)).not.toThrow();
    });

    test('preserves shared schema objects with $anchor', () => {
      const shared = {
        $anchor: 'shared-schema',
        type: 'object',
        properties: { foo: { type: 'string' } },
      };
      const schema = {
        type: 'object',
        properties: { first: shared, second: shared },
      };

      expect(() => OpenAPIValidator.compileSchema(new Ajv({ strict: false }), schema)).not.toThrow();
    });

    test('preserves shared schema objects containing a nested $id schema', () => {
      const inner = {
        $id: 'https://example.test/nested-shared-schema',
        type: 'string',
      };
      const outer = {
        type: 'object',
        properties: { inner },
      };
      const schema = {
        type: 'object',
        properties: { first: outer, second: outer },
      };

      expect(() => OpenAPIValidator.compileSchema(new Ajv({ strict: false }), schema)).not.toThrow();
    });

    test('bounds expansion for deeply shared schema DAGs', () => {
      let dag: Record<string, unknown> = { type: 'string' };
      for (let i = 0; i < 20; i++) {
        dag = {
          type: 'object',
          properties: { a: dag, b: dag },
        };
      }

      const validate = OpenAPIValidator.compileSchema(new Ajv({ strict: false }), dag);
      expect(typeof validate).toBe('function');
    });

    test('reports field-specific schemaPath for repeated $ref schemas in requestBody', async () => {
      const rawDefinition = {
        openapi: '3.0.3',
        info: { title: 'Test', version: '1.0.0' },
        paths: {
          '/enterData': {
            post: {
              operationId: 'enterData',
              requestBody: {
                required: true,
                content: {
                  'application/json': {
                    schema: { $ref: '#/components/schemas/EnterDataPayload' },
                  },
                },
              },
              responses: { '200': { description: 'ok' } },
            },
          },
        },
        components: {
          schemas: {
            EnterDataPayload: {
              type: 'object',
              properties: {
                distance: { $ref: '#/components/schemas/Datum' },
                weight: { $ref: '#/components/schemas/Datum' },
                temperature: { $ref: '#/components/schemas/Datum' },
              },
            },
            Unit: {
              type: 'string',
              enum: ['FEET', 'METERS', 'MILES', 'POUNDS', 'DEGREES_FAHRENHEIT'],
            },
            Datum: {
              type: 'object',
              required: ['value', 'unit'],
              properties: {
                value: { type: 'number' },
                unit: { $ref: '#/components/schemas/Unit' },
              },
            },
          },
        },
      };

      const definition = (await dereference(rawDefinition)) as OpenAPIV3_1.Document;
      const singleValidator = new OpenAPIValidator({ definition });
      const singleResult = singleValidator.validateRequest({
        method: 'POST',
        path: '/enterData',
        headers: { 'content-type': 'application/json' },
        body: {
          distance: { value: 10, unit: 'MILES' },
          weight: { value: 'one-hundred-fifty', unit: 'POUNDS' },
          temperature: { value: 85, unit: 'DEGREES_FAHRENHEIT' },
        },
      });

      expect(singleResult.valid).toBe(false);
      expect(singleResult.errors).toHaveLength(1);
      expect(singleResult.errors).toEqual([
        expect.objectContaining({
          message: 'must be number',
          instancePath: '/requestBody/weight/value',
          schemaPath: '#/properties/requestBody/properties/weight/properties/value/type',
        }),
      ]);

      const nestedRefResult = singleValidator.validateRequest({
        method: 'POST',
        path: '/enterData',
        headers: { 'content-type': 'application/json' },
        body: {
          distance: { value: 10, unit: 'MILES' },
          weight: { value: 150, unit: 'POUNDS' },
          temperature: { value: 85, unit: 'INVALID' },
        },
      });

      expect(nestedRefResult.valid).toBe(false);
      expect(nestedRefResult.errors).toHaveLength(1);
      expect(nestedRefResult.errors).toEqual([
        expect.objectContaining({
          keyword: 'enum',
          instancePath: '/requestBody/temperature/unit',
          schemaPath: '#/properties/requestBody/properties/temperature/properties/unit/enum',
        }),
      ]);

      const multiValidator = new OpenAPIValidator({ definition, ajvOpts: { allErrors: true } });
      const multiResult = multiValidator.validateRequest({
        method: 'POST',
        path: '/enterData',
        headers: { 'content-type': 'application/json' },
        body: {
          distance: { value: 10, unit: 'MILES' },
          weight: { value: 'one-hundred-fifty', unit: 'POUNDS' },
          temperature: { value: 'eighty-five', unit: 'DEGREES_FAHRENHEIT' },
        },
      });

      expect(multiResult.valid).toBe(false);
      expect(multiResult.errors).toHaveLength(2);
      expect(multiResult.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: 'must be number',
            instancePath: '/requestBody/weight/value',
            schemaPath: '#/properties/requestBody/properties/weight/properties/value/type',
          }),
          expect.objectContaining({
            message: 'must be number',
            instancePath: '/requestBody/temperature/value',
            schemaPath: '#/properties/requestBody/properties/temperature/properties/value/type',
          }),
        ]),
      );
    });
  });
});
