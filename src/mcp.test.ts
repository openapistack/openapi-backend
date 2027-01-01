/* eslint-disable @typescript-eslint/no-explicit-any */

import * as http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import Fastify from 'fastify';
import { OpenAPIBackend, Context } from './backend';
import { createMcpServer, lambda, McpResponse, McpServer, McpServerOptions, MCP_PROTOCOL_VERSION } from './mcp';

const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const createDefinition = (): any => ({
  openapi: '3.1.0',
  info: { title: 'Pet Store', version: '1.2.3', description: 'An API for pets and their owners.' },
  paths: {
    '/pets': {
      get: {
        operationId: 'getPets',
        summary: 'List pets',
        tags: ['pets'],
        parameters: [
          {
            name: 'limit',
            in: 'query',
            description: 'How many pets to return',
            schema: { type: 'integer', minimum: 1 },
          },
          { name: 'tags', in: 'query', explode: false, schema: { type: 'array', items: { type: 'string' } } },
          { name: 'x-request-id', in: 'header', schema: { type: 'string' } },
          { name: 'x-api-key', in: 'header', schema: { type: 'string' } },
          { name: 'x-forwarded-user', in: 'header', schema: { type: 'string' } },
        ],
        responses: {
          200: {
            description: 'Pets',
            headers: { 'x-total-count': { schema: { type: 'integer' } } },
            ...json({ type: 'array', items: ref('Pet') }),
          },
        },
      },
      post: {
        operationId: 'createPet',
        summary: 'Create a pet',
        tags: ['pets'],
        security: [{ jwt: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: ref('NewPet'), example: { name: 'Garfield', type: 'cat' } },
          },
        },
        responses: { 201: { description: 'Created', ...json(ref('Pet')) }, 401: { description: 'Unauthorized' } },
      },
    },
    '/pets/search': {
      post: {
        operationId: 'searchPets',
        summary: 'Search pets',
        tags: ['pets'],
        'x-mcp': { access: 'read' },
        requestBody: { required: true, ...json({ type: 'object', properties: { name: { type: 'string' } } }) },
        responses: { 200: { description: 'Pets', ...json({ type: 'array', items: ref('Pet') }) } },
      },
    },
    '/pets/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
      get: {
        operationId: 'getPetById',
        summary: 'Get a pet by id',
        tags: ['pets'],
        responses: { 200: { description: 'Pet', ...json(ref('Pet')) }, 404: { description: 'Not found' } },
      },
      put: {
        operationId: 'replacePet',
        summary: 'Replace a pet',
        tags: ['pets'],
        requestBody: { required: true, ...json(ref('NewPet')) },
        responses: { 200: { description: 'Pet', ...json(ref('Pet')) } },
      },
      delete: {
        operationId: 'deletePetById',
        summary: 'Delete a pet',
        tags: ['pets'],
        deprecated: true,
        responses: { 204: { description: 'Deleted' } },
      },
    },
    '/owners/{name}': {
      get: {
        operationId: 'getOwner',
        summary: 'Get an owner',
        description: 'Returns the person a pet belongs to',
        tags: ['owners'],
        security: [{ jwt: [] }],
        parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Owner' }, 401: { description: 'Unauthorized' } },
      },
    },
    '/owners/me': {
      get: { operationId: 'getCurrentOwner', tags: ['owners'], responses: { 200: { description: 'Me' } } },
    },
    '/categories': {
      get: {
        operationId: 'getCategories',
        summary: 'List the category tree',
        responses: { 200: { description: 'Categories', ...json({ type: 'array', items: ref('Category') }) } },
      },
    },
    '/big': {
      get: { operationId: 'getBig', responses: { 200: { description: 'A lot of text' } } },
    },
    '/internal/reindex': {
      'x-mcp': { access: 'none' },
      post: { operationId: 'reindex', responses: { 202: { description: 'Started' } } },
    },
    '/unnamed': {
      get: { responses: { 200: { description: 'No operationId' } } },
    },
  },
  components: {
    securitySchemes: {
      jwt: { type: 'http', scheme: 'bearer' },
      key: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
    },
    schemas: {
      Pet: {
        type: 'object',
        required: ['id', 'name', 'type'],
        properties: {
          id: { type: 'integer' },
          name: { type: 'string' },
          type: { type: 'string', enum: ['cat', 'dog'] },
        },
      },
      NewPet: {
        type: 'object',
        required: ['name', 'type'],
        additionalProperties: false,
        properties: { name: { type: 'string', minLength: 1 }, type: { type: 'string', enum: ['cat', 'dog'] } },
      },
      Category: {
        type: 'object',
        properties: { name: { type: 'string' }, children: { type: 'array', items: ref('Category') } },
      },
    },
  },
});

interface Setup {
  api: OpenAPIBackend<any>;
  app: express.Express;
  mcp: McpServer;
  /** the requests that reached api.handleRequest() */
  seen: { operationId: string; headers: any }[];
}

async function setup(options: McpServerOptions = {}, definition = createDefinition(), quick = true): Promise<Setup> {
  const seen: Setup['seen'] = [];
  const api = new OpenAPIBackend({ definition, strict: true, quick });
  const garfield = { id: 1, name: 'Garfield', type: 'cat' };
  api.register({
    getPets: (c: Context, _req: express.Request, res: express.Response) =>
      res.set('x-total-count', '1').set('set-cookie', 'session=secret').set('x-internal', 'yes').json([garfield]),
    createPet: (c: Context, _req: express.Request, res: express.Response) =>
      res.status(201).json({ id: 2, ...c.request.requestBody }),
    searchPets: (_c: Context, _req: express.Request, res: express.Response) => res.json([garfield]),
    getPetById: (c: Context, _req: express.Request, res: express.Response) =>
      Number(c.request.params.id) === 1 ? res.json(garfield) : res.status(404).json({ message: 'no such pet' }),
    replacePet: (c: Context, _req: express.Request, res: express.Response) =>
      res.json({ id: Number(c.request.params.id), ...c.request.requestBody }),
    deletePetById: (_c: Context, _req: express.Request, res: express.Response) => res.status(204).end(),
    getOwner: (c: Context, _req: express.Request, res: express.Response) =>
      res.json({ name: c.request.params.name, user: c.security.jwt.user }),
    getCurrentOwner: (_c: Context, _req: express.Request, res: express.Response) => res.json({ name: 'me' }),
    getCategories: (_c: Context, _req: express.Request, res: express.Response) => res.json([]),
    getBig: (_c: Context, _req: express.Request, res: express.Response) =>
      res.type('text/plain').send('x'.repeat(5000)),
    reindex: (_c: Context, _req: express.Request, res: express.Response) => res.status(202).end(),
    postRoutingHandler: (c: Context) => {
      seen.push({ operationId: c.operation?.operationId as string, headers: c.request.headers });
    },
    unauthorizedHandler: (_c: Context, _req: express.Request, res: express.Response) =>
      res.status(401).set('www-authenticate', 'Bearer realm="pets"').json({ message: 'unauthorized' }),
    validationFail: (c: Context, _req: express.Request, res: express.Response) =>
      res.status(400).json({ message: 'invalid', errors: c.validation.errors }),
    notFound: (_c: Context, _req: express.Request, res: express.Response) =>
      res.status(404).json({ message: 'not found' }),
  });
  api.registerSecurityHandler('jwt', (c: Context) =>
    c.request.headers['authorization'] === 'Bearer good-token' ? { user: 'jon' } : false,
  );
  await api.init();

  const app = express();
  app.use(express.json({ type: ['application/json', 'application/*+json'] }));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.text());
  const mcp = createMcpServer(api, { app, ...options });
  app.use('/mcp', mcp.node);
  app.use((req, res) => api.handleRequest(req as any, req, res));
  return { api, app, mcp, seen };
}

let nextId = 1;

/**
 * Sends a JSON-RPC request the way a 2026-07-28 client does
 */
async function rpc(
  mcp: McpServer,
  method: string,
  params: any = {},
  headers: { [name: string]: string } = {},
): Promise<McpResponse & { body: any }> {
  return mcp.handleRequest({
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'mcp-protocol-version': MCP_PROTOCOL_VERSION,
      'mcp-method': method,
      ...(method === 'tools/call' ? { 'mcp-name': params.name } : {}),
      ...headers,
    },
    body: {
      jsonrpc: '2.0',
      id: nextId++,
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION,
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    },
  }) as any;
}

async function callTool(mcp: McpServer, name: string, args: any = {}, headers: { [name: string]: string } = {}) {
  const res = await rpc(mcp, 'tools/call', { name, arguments: args }, headers);
  expect(res.status).toBe(200);
  expect(res.body.error).toBeUndefined();
  return res.body.result as { content: { type: string; text: string }[]; structuredContent?: any; isError?: boolean };
}

const errorText = (result: { content: { text: string }[]; isError?: boolean }) => {
  expect(result.isError).toBe(true);
  return result.content[0].text;
};

const operationIds = (result: { structuredContent?: any }) =>
  result.structuredContent.operations.map((operation: any) => operation.operationId);

describe('createMcpServer', () => {
  describe('options', () => {
    test('needs an app or transformResponse', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition() });
      expect(() => createMcpServer(api)).toThrow(/createMcpServer\(\): pass the app/);
    });

    test('rejects an unknown access level', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition() });
      expect(() => createMcpServer(api, { app: express(), access: 'write' as any })).toThrow(/`access` must be/);
    });

    test('rejects incomplete oauth options', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition() });
      const app = express();
      expect(() =>
        createMcpServer(api, { app, oauth: { resource: 'not a url', authorizationServers: ['https://auth'] } }),
      ).toThrow(/`oauth.resource` must be the URL/);
      expect(() =>
        createMcpServer(api, { app, oauth: { resource: 'https://api.example.com/mcp', authorizationServers: [] } }),
      ).toThrow(/`oauth.authorizationServers` must list/);
    });
  });

  describe('protocol', () => {
    test('server/discover describes the server', async () => {
      const { mcp } = await setup();
      const res = await rpc(mcp, 'server/discover');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/json');
      expect(res.body.result).toMatchObject({
        resultType: 'complete',
        supportedVersions: ['2026-07-28', '2025-11-25', '2025-06-18'],
        capabilities: { tools: {} },
        ttlMs: 3600000,
        cacheScope: 'public',
        _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'Pet Store', version: '1.2.3' } },
      });
      expect(res.body.result.instructions).toContain('Pet Store');
      expect(res.body.result.instructions).toContain('Only read operations are available');
    });

    test('uses the instructions option', async () => {
      const { mcp } = await setup({ instructions: 'Be kind to the pets.' });
      const res = await rpc(mcp, 'server/discover');
      expect(res.body.result.instructions).toBe('Be kind to the pets.');
    });

    test('tools/list exposes three tools by default, and reads only', async () => {
      const { mcp } = await setup();
      const res = await rpc(mcp, 'tools/list');
      const tools = res.body.result.tools;
      expect(tools.map((tool: any) => tool.name)).toEqual([
        'search_operations',
        'describe_operation',
        'call_read_operation',
      ]);
      expect(tools.every((tool: any) => tool.annotations.readOnlyHint === true)).toBe(true);
      expect(tools.every((tool: any) => tool.inputSchema.type === 'object')).toBe(true);
      expect(res.body.result).toMatchObject({ resultType: 'complete', ttlMs: 3600000, cacheScope: 'public' });
      // the search tool tells the model what the API is about
      expect(tools[0].description).toContain('Pet Store 1.2.3. An API for pets and their owners. 7 operations.');
      expect(tools[0].description).toContain('Tags: pets (3), owners (2).');
      expect(tools[0].inputSchema.properties.access).toBeUndefined();
    });

    test('tools/list adds the write tool with access: read-write', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      const tools = (await rpc(mcp, 'tools/list')).body.result.tools;
      expect(tools.map((tool: any) => tool.name)).toEqual([
        'search_operations',
        'describe_operation',
        'call_read_operation',
        'call_write_operation',
      ]);
      expect(tools[2].annotations).toEqual({ readOnlyHint: true, idempotentHint: true });
      expect(tools[3].annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
    });

    test('tools/list has one call tool with split: false', async () => {
      const readWrite = await setup({ access: 'read-write', split: false });
      const tools = (await rpc(readWrite.mcp, 'tools/list')).body.result.tools;
      expect(tools.map((tool: any) => tool.name)).toEqual([
        'search_operations',
        'describe_operation',
        'call_operation',
      ]);
      expect(tools[2].annotations.readOnlyHint).toBe(false);

      const readOnly = await setup({ split: false });
      const readTools = (await rpc(readOnly.mcp, 'tools/list')).body.result.tools;
      expect(readTools[2].annotations.readOnlyHint).toBe(true);
    });

    test('answers unknown methods with 404 and method not found', async () => {
      const { mcp } = await setup();
      const res = await rpc(mcp, 'resources/list');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(-32601);
    });

    test('answers unknown tools with invalid params', async () => {
      const { mcp } = await setup();
      const res = await rpc(mcp, 'tools/call', { name: 'call_write_operation', arguments: {} });
      expect(res.body.error).toMatchObject({ code: -32602, message: 'Unknown tool: call_write_operation' });
    });

    test('accepts notifications with 202 and no body', async () => {
      const { mcp } = await setup();
      const res = await mcp.handleRequest({
        method: 'POST',
        headers: {},
        body: { jsonrpc: '2.0', method: 'notifications/initialized' },
      });
      expect(res).toEqual({ status: 202, headers: {} });
    });

    test('only accepts POST', async () => {
      const { mcp } = await setup();
      for (const method of ['GET', 'DELETE', 'PUT']) {
        const res = await mcp.handleRequest({ method, headers: {} });
        expect(res.status).toBe(405);
        expect(res.headers.allow).toBe('POST');
      }
    });

    test('rejects a body that is not JSON', async () => {
      const { mcp } = await setup();
      const res: any = await mcp.handleRequest({ method: 'POST', headers: {}, body: '{"jsonrpc":' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe(-32700);
    });

    test('rejects batches and other invalid requests', async () => {
      const { mcp } = await setup();
      const bodies = [
        [],
        [{ jsonrpc: '2.0', id: 1, method: 'ping' }],
        'null',
        { id: 1, method: 'ping' },
        { jsonrpc: '2.0', id: 1 },
      ];
      for (const body of bodies) {
        const res: any = await mcp.handleRequest({ method: 'POST', headers: {}, body });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe(-32600);
      }
      const badId: any = await mcp.handleRequest({
        method: 'POST',
        headers: {},
        body: { jsonrpc: '2.0', id: {}, method: 'ping' },
      });
      expect(badId.body.error.code).toBe(-32600);
      const badParams: any = await mcp.handleRequest({
        method: 'POST',
        headers: {},
        body: { jsonrpc: '2.0', id: 1, method: 'ping', params: [1] },
      });
      expect(badParams.body.error.code).toBe(-32602);
    });

    test('parses string and Buffer bodies', async () => {
      const { mcp } = await setup();
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
      for (const value of [body, Buffer.from(body)]) {
        const res: any = await mcp.handleRequest({ method: 'POST', headers: {}, body: value });
        expect(res.body).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
      }
    });

    test('M6: ids and versions that are not strings or numbers are not echoed', async () => {
      const { mcp } = await setup();
      const deep = JSON.parse(`${'['.repeat(20000)}${']'.repeat(20000)}`);
      const noMethod: any = await mcp.handleRequest({
        method: 'POST',
        headers: {},
        body: { jsonrpc: '2.0', id: deep },
      });
      expect(noMethod.status).toBe(400);
      expect(noMethod.body.id).toBeNull();
      const version: any = await mcp.handleRequest({
        method: 'POST',
        headers: { 'mcp-protocol-version': '1900-01-01' },
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: { _meta: { 'io.modelcontextprotocol/protocolVersion': deep } },
        },
      });
      expect(version.status).toBe(400);
      expect(JSON.stringify(version.body).length).toBeLessThan(500);

      // the wrappers serialise whatever comes back
      const raw = `{"jsonrpc":"2.0","id":${'['.repeat(20000)}${']'.repeat(20000)}}`;
      const viaFetch = await mcp.fetch(new Request('https://api.example.com/mcp', { method: 'POST', body: raw }));
      expect(viaFetch.status).toBe(400);
      expect(((await viaFetch.json()) as any).id).toBeNull();
      const viaLambda = await mcp.lambda({ httpMethod: 'POST', path: '/mcp', headers: {}, body: raw });
      expect(viaLambda.statusCode).toBe(400);
    });

    test('M6: never rejects', async () => {
      const { mcp } = await setup();
      const res: any = await mcp.handleRequest(undefined as any);
      expect(res.status).toBe(500);
      expect(res.body.error).toEqual({ code: -32603, message: 'Internal error' });
    });

    describe('headers', () => {
      test('rejects an unsupported protocol version, naming the supported ones', async () => {
        const { mcp } = await setup();
        const res: any = await mcp.handleRequest({
          method: 'POST',
          headers: { 'mcp-protocol-version': '1900-01-01', 'mcp-method': 'tools/list' },
          body: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
            params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } },
          },
        });
        expect(res.status).toBe(400);
        expect(res.body.error).toMatchObject({
          code: -32022,
          data: { supported: ['2026-07-28', '2025-11-25', '2025-06-18'], requested: '1900-01-01' },
        });
      });

      test('rejects a version header that disagrees with the body', async () => {
        const { mcp } = await setup();
        const res = await rpc(mcp, 'tools/list', {}, { 'mcp-protocol-version': '2025-11-25' });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe(-32020);
      });

      test('rejects a stateless request without the version header', async () => {
        const { mcp } = await setup();
        const res: any = await mcp.handleRequest({
          method: 'POST',
          headers: { 'mcp-method': 'tools/list' },
          body: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/list',
            params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION } },
          },
        });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe(-32020);
      });

      test('rejects a request without the version in _meta', async () => {
        const { mcp } = await setup();
        const res: any = await mcp.handleRequest({
          method: 'POST',
          headers: { 'mcp-protocol-version': MCP_PROTOCOL_VERSION, 'mcp-method': 'tools/list' },
          body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe(-32602);
      });

      test('rejects Mcp-Method and Mcp-Name headers that are missing or disagree with the body', async () => {
        const { mcp } = await setup();
        const wrongMethod = await rpc(mcp, 'tools/list', {}, { 'mcp-method': 'tools/call' });
        expect(wrongMethod.status).toBe(400);
        expect(wrongMethod.body.error.code).toBe(-32020);

        const call = { name: 'search_operations', arguments: {} };
        const wrongName = await rpc(mcp, 'tools/call', call, { 'mcp-name': 'describe_operation' });
        expect(wrongName.status).toBe(400);
        expect(wrongName.body.error.code).toBe(-32020);

        const noName = await rpc(mcp, 'tools/call', call, { 'mcp-name': undefined as any });
        expect(noName.body.error.code).toBe(-32020);
        const noMethod = await rpc(mcp, 'tools/list', {}, { 'mcp-method': undefined as any });
        expect(noMethod.body.error.code).toBe(-32020);
      });

      test('decodes a base64 Mcp-Name header, and reads header names in any case', async () => {
        const { mcp } = await setup();
        const encoded = `=?base64?${Buffer.from('search_operations').toString('base64')}?=`;
        const res: any = await mcp.handleRequest({
          method: 'POST',
          headers: { 'MCP-Protocol-Version': MCP_PROTOCOL_VERSION, 'Mcp-Method': 'tools/call', 'Mcp-Name': encoded },
          body: {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'search_operations',
              arguments: {},
              _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION },
            },
          },
        });
        expect(res.status).toBe(200);
        expect(res.body.result.structuredContent.total).toBe(7);
      });
    });

    describe('origin', () => {
      test('rejects requests from browser origins by default', async () => {
        const { mcp } = await setup();
        const res = await rpc(mcp, 'tools/list', {}, { origin: 'https://evil.example' });
        expect(res.status).toBe(403);
      });

      test('allows the origins in allowedOrigins', async () => {
        const { mcp } = await setup({ allowedOrigins: ['https://app.example.com'] });
        expect((await rpc(mcp, 'tools/list', {}, { origin: 'https://app.example.com' })).status).toBe(200);
        expect((await rpc(mcp, 'tools/list', {}, { origin: 'https://evil.example' })).status).toBe(403);
      });

      test('allows any origin with *', async () => {
        const { mcp } = await setup({ allowedOrigins: ['*'] });
        expect((await rpc(mcp, 'tools/list', {}, { origin: 'https://anything.example' })).status).toBe(200);
      });
    });

    describe('older clients', () => {
      const legacy = (mcp: McpServer, body: any, headers: any = {}) =>
        mcp.handleRequest({ method: 'POST', headers, body }) as any;

      test('answers initialize without creating a session', async () => {
        const { mcp } = await setup();
        const res = await legacy(mcp, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } },
        });
        expect(res.status).toBe(200);
        expect(res.headers['mcp-session-id']).toBeUndefined();
        expect(res.body.result).toMatchObject({
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'Pet Store', version: '1.2.3' },
        });
        expect(res.body.result.resultType).toBeUndefined();
      });

      test('offers the latest handshake revision when the requested one is unknown', async () => {
        const { mcp } = await setup();
        const res = await legacy(mcp, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2024-11-05' },
        });
        expect(res.body.result.protocolVersion).toBe('2025-11-25');
      });

      test('serves tools to clients that send an older version header, or none', async () => {
        const { mcp } = await setup();
        for (const headers of [{ 'mcp-protocol-version': '2025-11-25' }, {}]) {
          const list = await legacy(mcp, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, headers);
          expect(list.body.result.tools).toHaveLength(3);
          expect(list.body.result.resultType).toBeUndefined();
          const call = await legacy(
            mcp,
            {
              jsonrpc: '2.0',
              id: 3,
              method: 'tools/call',
              params: { name: 'call_read_operation', arguments: { operationId: 'getPetById', params: { id: 1 } } },
            },
            headers,
          );
          expect(call.body.result.structuredContent.body).toEqual({ id: 1, name: 'Garfield', type: 'cat' });
          const unknown = await legacy(mcp, { jsonrpc: '2.0', id: 4, method: 'resources/list' }, headers);
          expect(unknown.status).toBe(200);
          expect(unknown.body.error.code).toBe(-32601);
        }
        expect((await legacy(mcp, { jsonrpc: '2.0', id: 5, method: 'ping' })).body.result).toEqual({});
      });

      test('with legacy: false, names the supported versions instead', async () => {
        const { mcp } = await setup({ legacy: false });
        const init = await legacy(mcp, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-11-25' },
        });
        expect(init.status).toBe(400);
        expect(init.body.error).toMatchObject({
          code: -32022,
          data: { supported: ['2026-07-28'], requested: '2025-11-25' },
        });

        const old = await legacy(
          mcp,
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
          { 'mcp-protocol-version': '2025-11-25' },
        );
        expect(old.body.error.code).toBe(-32022);
        const none = await legacy(mcp, { jsonrpc: '2.0', id: 3, method: 'tools/list' });
        expect(none.status).toBe(400);
        expect(none.body.error.code).toBe(-32020);

        const discover = await rpc(mcp, 'server/discover');
        expect(discover.body.result.supportedVersions).toEqual(['2026-07-28']);
      });
    });
  });

  describe('search_operations', () => {
    test('lists every exposed operation without a query, in definition order', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      const result = await callTool(mcp, 'search_operations');
      expect(operationIds(result)).toEqual([
        'getPets',
        'createPet',
        'searchPets',
        'getPetById',
        'replacePet',
        'deletePetById',
        'getOwner',
        'getCurrentOwner',
        'getCategories',
        'getBig',
      ]);
      expect(result.structuredContent.total).toBe(10);
      expect(result.structuredContent.operations[0]).toEqual({
        operationId: 'getPets',
        method: 'GET',
        path: '/pets',
        summary: 'List pets',
        access: 'read',
        tags: ['pets'],
      });
      // the same content as text, for clients that don't read structured content
      expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
    });

    test('hides writes, access: none operations and operations without an operationId', async () => {
      const { mcp } = await setup();
      const result = await callTool(mcp, 'search_operations');
      expect(operationIds(result)).toEqual([
        'getPets',
        'searchPets',
        'getPetById',
        'getOwner',
        'getCurrentOwner',
        'getCategories',
        'getBig',
      ]);
    });

    test('ranks by keyword, with the operationId and summary first', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      expect(operationIds(await callTool(mcp, 'search_operations', { query: 'create pet' }))[0]).toBe('createPet');
      expect(operationIds(await callTool(mcp, 'search_operations', { query: 'owner' }))).toEqual([
        'getOwner',
        'getCurrentOwner',
      ]);
      // finds words in the description and in the path, and matches plurals
      expect(operationIds(await callTool(mcp, 'search_operations', { query: 'person' }))).toEqual(['getOwner']);
      expect(operationIds(await callTool(mcp, 'search_operations', { query: 'categories' }))).toEqual([
        'getCategories',
      ]);
      expect(operationIds(await callTool(mcp, 'search_operations', { query: 'category' }))).toEqual(['getCategories']);
      expect((await callTool(mcp, 'search_operations', { query: 'invoices' })).structuredContent).toEqual({
        operations: [],
        total: 0,
      });
    });

    test('ranks deprecated operations last, and flags them', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      const result = await callTool(mcp, 'search_operations', { query: 'delete pet' });
      const operations = result.structuredContent.operations;
      expect(operations[operations.length - 1]).toMatchObject({ operationId: 'deletePetById', deprecated: true });
    });

    test('filters by tag and access', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      expect(operationIds(await callTool(mcp, 'search_operations', { tag: 'Owners' }))).toEqual([
        'getOwner',
        'getCurrentOwner',
      ]);
      expect(operationIds(await callTool(mcp, 'search_operations', { access: 'write' }))).toEqual([
        'createPet',
        'replacePet',
        'deletePetById',
      ]);
      expect(
        operationIds(await callTool(mcp, 'search_operations', { query: 'pet', access: 'read', tag: 'pets' })),
      ).toEqual(expect.arrayContaining(['getPets', 'searchPets', 'getPetById']));
    });

    test('pages with limit and cursor', async () => {
      const { mcp } = await setup();
      const first = await callTool(mcp, 'search_operations', { limit: 3 });
      expect(operationIds(first)).toEqual(['getPets', 'searchPets', 'getPetById']);
      expect(first.structuredContent.total).toBe(7);
      const second = await callTool(mcp, 'search_operations', { limit: 3, cursor: first.structuredContent.nextCursor });
      expect(operationIds(second)).toEqual(['getOwner', 'getCurrentOwner', 'getCategories']);
      const third = await callTool(mcp, 'search_operations', { limit: 3, cursor: second.structuredContent.nextCursor });
      expect(operationIds(third)).toEqual(['getBig']);
      expect(third.structuredContent.nextCursor).toBeUndefined();
    });

    test('reports invalid arguments as tool errors', async () => {
      const { mcp } = await setup();
      expect(errorText(await callTool(mcp, 'search_operations', { query: 1 }))).toContain('"query" must be a string');
      expect(errorText(await callTool(mcp, 'search_operations', { access: 'admin' }))).toContain('"access" must be');
      expect(errorText(await callTool(mcp, 'search_operations', { limit: 0 }))).toContain('"limit" must be');
      expect(errorText(await callTool(mcp, 'search_operations', { cursor: 'nope' }))).toContain('Unknown "cursor"');
      const res = await rpc(mcp, 'tools/call', { name: 'search_operations', arguments: [] });
      expect(errorText(res.body.result)).toContain('must be an object');
    });
  });

  describe('describe_operation', () => {
    test.each([true, false])(
      'returns the contract of an operation, with shared schemas under $defs (quick: %s)',
      async (quick) => {
        const { mcp } = await setup({ access: 'read-write' }, createDefinition(), quick);
        const result = await callTool(mcp, 'describe_operation', { operationId: 'createPet' });
        expect(result.structuredContent).toEqual({
          operationId: 'createPet',
          method: 'POST',
          path: '/pets',
          summary: 'Create a pet',
          access: 'write',
          tags: ['pets'],
          destructive: false,
          idempotent: false,
          callWith: 'call_write_operation',
          security: ['jwt'],
          contentType: 'application/json',
          arguments: {
            type: 'object',
            properties: { body: { $ref: '#/$defs/NewPet' } },
            required: ['body'],
            additionalProperties: false,
          },
          example: { body: { name: 'Garfield', type: 'cat' } },
          responses: {
            201: { description: 'Created', contentType: 'application/json', schema: { $ref: '#/$defs/Pet' } },
            401: { description: 'Unauthorized' },
          },
          $defs: {
            NewPet: createDefinition().components.schemas.NewPet,
            Pet: createDefinition().components.schemas.Pet,
          },
        });
      },
    );

    test('groups parameters by location, and leaves out headers that carry credentials', async () => {
      const { mcp } = await setup();
      const result = await callTool(mcp, 'describe_operation', { operationId: 'getPets' });
      expect(result.structuredContent.arguments).toEqual({
        type: 'object',
        properties: {
          query: {
            type: 'object',
            properties: {
              limit: { description: 'How many pets to return', type: 'integer', minimum: 1 },
              tags: { type: 'array', items: { type: 'string' } },
            },
            additionalProperties: false,
          },
          headers: {
            type: 'object',
            properties: { 'x-request-id': { type: 'string' } },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      });
      expect(result.structuredContent).toMatchObject({
        access: 'read',
        idempotent: true,
        callWith: 'call_read_operation',
      });
      expect(result.structuredContent.destructive).toBeUndefined();
    });

    test('requires path parameters, including the ones of the path item', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      const result = await callTool(mcp, 'describe_operation', { operationId: 'replacePet' });
      expect(result.structuredContent.arguments).toMatchObject({
        properties: {
          params: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
          body: { $ref: '#/$defs/NewPet' },
        },
        required: ['params', 'body'],
      });
      expect(result.structuredContent).toMatchObject({ access: 'write', destructive: true, idempotent: true });
    });

    test.each([true, false])('keeps recursive schemas finite (quick: %s)', async (quick) => {
      const definition = createDefinition();
      const { mcp } = await setup({}, definition, quick);
      const result = await callTool(mcp, 'describe_operation', { operationId: 'getCategories' });
      expect(result.structuredContent.responses[200].schema).toEqual({
        type: 'array',
        items: { $ref: '#/$defs/Category' },
      });
      expect(result.structuredContent.$defs).toEqual({
        Category: {
          type: 'object',
          properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#/$defs/Category' } } },
        },
      });
    });

    test('keeps recursive schemas that are not named components finite', async () => {
      const definition = createDefinition();
      const tree = '#/paths/~1tree/get/responses/200/content/application~1json/schema';
      definition.paths['/tree'] = {
        get: {
          operationId: 'getTree',
          responses: {
            200: {
              description: 'Tree',
              ...json({ type: 'object', properties: { children: { type: 'array', items: { $ref: tree } } } }),
            },
          },
        },
      };
      const { mcp } = await setup({}, definition, false);
      const result = await callTool(mcp, 'describe_operation', { operationId: 'getTree' });
      const node = { type: 'object', properties: { children: { type: 'array', items: { $ref: '#/$defs/Schema1' } } } };
      expect(result.structuredContent.responses[200].schema).toEqual(node);
      expect(result.structuredContent.$defs).toEqual({ Schema1: node });
    });

    test('keeps schemas whose names are taken or built in', async () => {
      const definition = createDefinition();
      const tree = '#/paths/~1tree/get/responses/200/content/application~1json/schema';
      definition.components.schemas.constructor = { type: 'string', description: 'named like a built-in' };
      definition.components.schemas.Schema1 = { type: 'integer' };
      definition.paths['/tree'] = {
        get: {
          operationId: 'getTree',
          parameters: [
            { name: 'a', in: 'query', schema: ref('constructor') },
            { name: 'b', in: 'query', schema: ref('Schema1') },
          ],
          responses: {
            200: {
              description: 'Tree',
              ...json({ type: 'object', properties: { children: { type: 'array', items: { $ref: tree } } } }),
            },
          },
        },
      };
      const { mcp } = await setup({}, definition, false);
      const result = await callTool(mcp, 'describe_operation', { operationId: 'getTree' });
      const defs = result.structuredContent.$defs;
      expect(result.structuredContent.arguments.properties.query.properties).toEqual({
        a: { $ref: '#/$defs/constructor' },
        b: { $ref: '#/$defs/Schema1' },
      });
      expect(Object.keys(defs).sort()).toEqual(['Schema1', 'Schema2', 'constructor']);
      expect(defs.constructor).toEqual({ type: 'string', description: 'named like a built-in' });
      expect(defs.Schema1).toEqual({ type: 'integer' });
      expect(defs.Schema2.properties.children.items).toEqual({ $ref: '#/$defs/Schema2' });
    });

    test('turns nullable into a type in OpenAPI 3.0 definitions', async () => {
      const definition = createDefinition();
      definition.openapi = '3.0.3';
      definition.components.schemas.Pet.properties.name = { type: 'string', nullable: true };
      const { mcp } = await setup({}, definition);
      const result = await callTool(mcp, 'describe_operation', { operationId: 'getPetById' });
      expect(result.structuredContent.$defs.Pet.properties.name).toEqual({ type: ['string', 'null'] });
    });

    test('names the single call tool with split: false', async () => {
      const { mcp } = await setup({ access: 'read-write', split: false });
      const result = await callTool(mcp, 'describe_operation', { operationId: 'createPet' });
      expect(result.structuredContent.callWith).toBe('call_operation');
    });

    test('suggests the closest operationId', async () => {
      const { mcp } = await setup();
      expect(errorText(await callTool(mcp, 'describe_operation', { operationId: 'getPetByID' }))).toBe(
        'Unknown operation getPetByID. Did you mean getPetById?',
      );
      expect(errorText(await callTool(mcp, 'describe_operation', { operationId: 'somethingElseEntirely' }))).toBe(
        'Unknown operation somethingElseEntirely. Find operations with search_operations.',
      );
      expect(errorText(await callTool(mcp, 'describe_operation', {}))).toContain('"operationId" is required');
      // long names are not compared, and not echoed in full
      const long = errorText(await callTool(mcp, 'describe_operation', { operationId: 'x'.repeat(100000) }));
      expect(long.length).toBeLessThan(250);
    });

    test('does not describe writes on a server that exposes reads only', async () => {
      const { mcp } = await setup();
      expect(errorText(await callTool(mcp, 'describe_operation', { operationId: 'createPet' }))).toBe(
        'createPet is a write operation. This server exposes reads only.',
      );
    });

    test('M3: treats access: none operations as if they did not exist', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      expect(errorText(await callTool(mcp, 'describe_operation', { operationId: 'reindex' }))).toBe(
        'Unknown operation reindex. Find operations with search_operations.',
      );
      // and are never suggested
      expect(errorText(await callTool(mcp, 'describe_operation', { operationId: 'reindx' }))).toBe(
        'Unknown operation reindx. Find operations with search_operations.',
      );
      expect((await callTool(mcp, 'search_operations', { query: 'reindex' })).structuredContent.total).toBe(0);
    });
  });

  describe('calling operations', () => {
    test('sends the call into the app and returns the response', async () => {
      const { mcp, seen } = await setup();
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPetById', params: { id: 1 } });
      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toEqual({
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8', etag: expect.any(String) },
        body: { id: 1, name: 'Garfield', type: 'cat' },
      });
      expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
      expect(seen.map((request) => request.operationId)).toEqual(['getPetById']);
    });

    test('serializes query and header parameters the way the definition says', async () => {
      const { mcp, seen } = await setup();
      const result = await callTool(mcp, 'call_read_operation', {
        operationId: 'getPets',
        query: { limit: 5, tags: ['a', 'b'] },
        headers: { 'X-Request-Id': 'abc' },
      });
      expect(result.structuredContent.status).toBe(200);
      expect(seen[0].headers['x-request-id']).toBe('abc');
    });

    test('returns error responses of the API as tool errors, with the response', async () => {
      const { mcp } = await setup();
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPetById', params: { id: 2 } });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ status: 404, body: { message: 'no such pet' } });
    });

    test('calls writes through the write tool', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      const created = await callTool(
        mcp,
        'call_write_operation',
        { operationId: 'createPet', body: { name: 'Odie', type: 'dog' } },
        { authorization: 'Bearer good-token' },
      );
      expect(created.structuredContent).toMatchObject({ status: 201, body: { id: 2, name: 'Odie', type: 'dog' } });

      const deleted = await callTool(mcp, 'call_write_operation', { operationId: 'deletePetById', params: { id: 1 } });
      expect(deleted.structuredContent).toEqual({ status: 204, headers: {} });
    });

    test('calls a POST marked as a read through the read tool', async () => {
      const { mcp } = await setup();
      const result = await callTool(mcp, 'call_read_operation', {
        operationId: 'searchPets',
        body: { name: 'Garfield' },
      });
      expect(result.structuredContent).toMatchObject({ status: 200, body: [{ id: 1 }] });
    });

    test('M2: the read tool never calls a write', async () => {
      const { mcp, seen } = await setup({ access: 'read-write' });
      const result = await callTool(mcp, 'call_read_operation', {
        operationId: 'createPet',
        body: { name: 'Odie', type: 'dog' },
      });
      expect(errorText(result)).toBe('createPet is a write operation. Use call_write_operation.');
      const read = await callTool(mcp, 'call_write_operation', { operationId: 'getPets' });
      expect(errorText(read)).toBe('getPets is a read operation. Use call_read_operation.');
      expect(seen).toEqual([]);
    });

    test('M3: writes are not callable on a server that exposes reads only', async () => {
      const { mcp, seen } = await setup();
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'deletePetById', params: { id: 1 } });
      expect(errorText(result)).toBe('deletePetById is a write operation. This server exposes reads only.');
      const single = await setup({ split: false });
      const viaSingle = await callTool(single.mcp, 'call_operation', {
        operationId: 'deletePetById',
        params: { id: 1 },
      });
      expect(errorText(viaSingle)).toBe('deletePetById is a write operation. This server exposes reads only.');
      expect(seen).toEqual([]);
      expect(single.seen).toEqual([]);
    });

    test('one call tool calls reads and writes with split: false', async () => {
      const { mcp } = await setup({ access: 'read-write', split: false });
      expect((await callTool(mcp, 'call_operation', { operationId: 'getPets' })).structuredContent.status).toBe(200);
      const replaced = await callTool(mcp, 'call_operation', {
        operationId: 'replacePet',
        params: { id: 7 },
        body: { name: 'Nermal', type: 'cat' },
      });
      expect(replaced.structuredContent.body).toEqual({ id: 7, name: 'Nermal', type: 'cat' });
    });

    test('M1, M3: access: none operations are not callable', async () => {
      const { mcp, seen } = await setup({ access: 'read-write' });
      const result = await callTool(mcp, 'call_write_operation', { operationId: 'reindex' });
      expect(errorText(result)).toContain('Unknown operation reindex');
      expect(seen).toEqual([]);
    });

    test('M5: never dispatches arguments that fail validation', async () => {
      const { mcp, seen } = await setup({ access: 'read-write' });
      const invalid = async (body: unknown) =>
        errorText(await callTool(mcp, 'call_write_operation', { operationId: 'createPet', body }));
      const text = await invalid({ name: 5, type: 'cat' });
      expect(text).toBe(
        'The arguments for createPet are not valid:\n- body.name: must be string\n' +
          'Use describe_operation to see what createPet takes.',
      );
      expect(await invalid({ name: 'Odie' })).toContain("- body.type: must have required property 'type'");
      expect(await invalid({ name: 'Odie', type: 'dog', extra: true })).toContain(
        '- body.extra: must NOT have additional properties',
      );
      expect(await invalid(undefined)).toContain('- body: must have required property');

      const query = await callTool(mcp, 'call_read_operation', { operationId: 'getPets', query: { limit: 0 } });
      expect(errorText(query)).toContain('- query.limit: must be >= 1');
      const param = await callTool(mcp, 'call_read_operation', { operationId: 'getPetById', params: { id: 'abc' } });
      expect(errorText(param)).toContain('- params.id: must be integer');
      expect(seen).toEqual([]);
    });

    test('M5: validates before dispatch even when the API would let the request through', async () => {
      // non-strict, and no validationFail handler: api.handleRequest() would call the operation handler
      const handled: string[] = [];
      const api = new OpenAPIBackend({ definition: createDefinition(), quick: true });
      api.register({
        createPet: (c: Context, _req: express.Request, res: express.Response) => {
          handled.push(c.operation.operationId as string);
          return res.status(201).json({ id: 2 });
        },
      });
      await api.init();
      const app = express();
      app.use(express.json());
      app.use((req, res) => api.handleRequest(req as any, req, res));
      const mcp = createMcpServer(api, { app, access: 'read-write' });

      const invalid = await callTool(mcp, 'call_write_operation', { operationId: 'createPet', body: { name: 5 } });
      expect(errorText(invalid)).toContain('The arguments for createPet are not valid:');
      expect(handled).toEqual([]);

      const valid = await callTool(mcp, 'call_write_operation', {
        operationId: 'createPet',
        body: { name: 'Odie', type: 'dog' },
      });
      expect(valid.structuredContent.status).toBe(201);
      expect(handled).toEqual(['createPet']);
    });

    test('M6: malformed tool arguments are tool errors', async () => {
      const { mcp, seen } = await setup({ access: 'read-write' });
      const values: any[] = [
        null,
        1,
        'x',
        [],
        [1],
        { a: 1 },
        true,
        '__proto__',
        { __proto__: null },
        { constructor: 'x' },
      ];
      for (const tool of ['call_read_operation', 'call_write_operation', 'describe_operation', 'search_operations']) {
        for (const value of values) {
          const calls = [
            value,
            { operationId: value },
            { operationId: 'getPets', params: value, query: value, headers: value },
            { operationId: 'createPet', body: value },
            { operationId: 'getPetById', params: { id: value } },
            { query: value, tag: value, access: value, limit: value, cursor: value },
          ];
          for (const args of calls) {
            const res = await rpc(mcp, 'tools/call', { name: tool, arguments: args });
            expect(res.status).toBe(200);
            expect(res.body.error).toBeUndefined();
            expect(Array.isArray(res.body.result.content)).toBe(true);
          }
        }
      }
      // only the calls that happened to be valid were dispatched
      const dispatched = new Set(seen.map((request) => request.operationId));
      expect([...dispatched].sort()).toEqual(['getPetById', 'getPets']);
    });

    test('explains arguments in the wrong place', async () => {
      const { mcp, seen } = await setup({ access: 'read-write' });
      const flat = await callTool(mcp, 'call_read_operation', { operationId: 'getPetById', id: 1 });
      expect(errorText(flat)).toContain('Unknown argument "id". Arguments are grouped by where they go in the request');
      const missing = await callTool(mcp, 'call_read_operation', { operationId: 'getPetById' });
      expect(errorText(missing)).toContain('Missing path parameter "id" for getPetById');
      const unknown = await callTool(mcp, 'call_read_operation', { operationId: 'getPets', params: { id: 1 } });
      expect(errorText(unknown)).toContain('Unknown path parameter "id" for getPets');
      const shape = await callTool(mcp, 'call_read_operation', { operationId: 'getPets', query: 'limit=1' });
      expect(errorText(shape)).toBe('"query" must be an object.');
      const body = await callTool(mcp, 'call_read_operation', { operationId: 'getPets', body: {} });
      expect(errorText(body)).toBe('getPets takes no body.');
      expect(seen).toEqual([]);
    });

    test('M1: a path parameter cannot reach another operation', async () => {
      const { mcp, seen } = await setup();
      // /owners/me is its own operation: the name "me" can't be used to reach it through getOwner
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getOwner', params: { name: 'me' } });
      expect(errorText(result)).toContain("getOwner can't be reached with these arguments");
      const traversal = await callTool(
        mcp,
        'call_read_operation',
        { operationId: 'getOwner', params: { name: '../internal/reindex' } },
        { authorization: 'Bearer good-token' },
      );
      expect(traversal.structuredContent).toMatchObject({ status: 200, body: { name: '../internal/reindex' } });
      expect(seen.map((request) => request.operationId)).toEqual(['getOwner']);
    });

    test('truncates large responses', async () => {
      const { mcp } = await setup({ maxResponseBytes: 100 });
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getBig' });
      expect(result.structuredContent).toMatchObject({
        status: 200,
        truncated: true,
        bytes: 5000,
        body: 'x'.repeat(100),
      });
      expect(result.structuredContent.note).toContain('Only the first 100 are included');
    });

    test('reports an app that fails as a tool error, without details', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition() });
      await api.init();
      const mcp = createMcpServer(api, {
        app: {
          send: () => {
            throw new Error('database password is hunter2');
          },
        },
      });
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPets' });
      expect(errorText(result)).toBe('The API failed to handle the request to getPets.');
    });

    test('leaves out binary response bodies', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition() });
      await api.init();
      const mcp = createMcpServer(api, {
        app: { send: () => ({ status: 200, headers: { 'content-type': 'image/png' }, body: Buffer.from([1, 2, 3]) }) },
      });
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPets' });
      expect(result.structuredContent).toEqual({
        status: 200,
        headers: { 'content-type': 'image/png' },
        body: null,
        bytes: 3,
        note: 'The response body is binary and was left out.',
      });
    });
  });

  describe('what is validated is what is sent', () => {
    // operations with a route next to a path parameter, and with bodies that are not application/json
    const setupMore = async (options: McpServerOptions = {}) => {
      const definition = createDefinition();
      Object.assign(definition.paths, {
        '/owners/{name}/profile': {
          get: { operationId: 'getOwnerProfile', tags: ['owners'], responses: { 200: { description: 'Profile' } } },
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
        },
        '/profile': {
          'x-mcp': { access: 'none' },
          get: { operationId: 'getAdminProfile', responses: { 200: { description: 'Not for agents' } } },
        },
        '/pets/{id}/patch': {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          patch: {
            operationId: 'patchPet',
            requestBody: { required: true, content: { 'application/merge-patch+json': { schema: ref('NewPet') } } },
            responses: { 200: { description: 'Pet' } },
          },
        },
        '/pets/form': {
          post: {
            operationId: 'createPetForm',
            requestBody: {
              required: true,
              content: {
                'application/x-www-form-urlencoded': {
                  schema: {
                    type: 'object',
                    required: ['name'],
                    additionalProperties: false,
                    properties: { name: { type: 'string' } },
                  },
                },
              },
            },
            responses: { 201: { description: 'Created' } },
          },
        },
        '/notes': {
          post: {
            operationId: 'createNote',
            requestBody: { required: true, content: { 'text/plain': { schema: { type: 'string' } } } },
            responses: { 201: { description: 'Created' } },
          },
        },
      });
      const handled: { operationId: string; body: any; query: any }[] = [];
      const api = new OpenAPIBackend({ definition, quick: true });
      const respond = (c: Context, req: express.Request, res: express.Response) => {
        handled.push({ operationId: c.operation.operationId as string, body: req.body, query: req.query });
        return res.json({ operationId: c.operation.operationId, body: req.body });
      };
      api.register({
        getOwner: respond,
        getOwnerProfile: respond,
        getAdminProfile: respond,
        getPets: respond,
        createPet: respond,
        patchPet: respond,
        createPetForm: respond,
        createNote: respond,
        notFound: (_c: Context, _req: express.Request, res: express.Response) =>
          res.status(404).json({ outside: true }),
      });
      await api.init();
      const app = express();
      app.use(express.json({ type: ['application/json', 'application/*+json'] }));
      app.use(express.urlencoded({ extended: true }));
      app.use(express.text());
      app.use((req, res) => api.handleRequest(req as any, req, res));
      // fetch-style apps and Fastify resolve dot segments when they parse the URL
      const viaFetch = {
        fetch: async (request: Request) => {
          const url = new URL(request.url);
          const result: any = await new Promise((resolve) => {
            const res: any = {
              statusCode: 200,
              status: (code: number) => ((res.statusCode = code), res),
              json: (body: unknown) => resolve({ status: res.statusCode, body }),
            };
            api.handleRequest({ method: request.method, path: url.pathname + url.search, headers: {} }, {}, res);
          });
          return Response.json(result.body, { status: result.status });
        },
      };
      return {
        handled,
        mcp: createMcpServer(api, { app, access: 'read-write', ...options }),
        fetchMcp: createMcpServer(api, { app: viaFetch, access: 'read-write', ...options }),
      };
    };

    test('M1: dot segments in path parameters reach no other route', async () => {
      const { mcp, fetchMcp, handled } = await setupMore();
      for (const server of [mcp, fetchMcp]) {
        for (const name of ['..', '.', '%2e%2e', '%2E.', '.%2e']) {
          // /owners/../profile would be /profile, an operation that is not exposed
          const hidden = await callTool(server, 'call_read_operation', {
            operationId: 'getOwnerProfile',
            params: { name },
          });
          // /owners/.. would be /, a route outside the definition
          const outside = await callTool(server, 'call_read_operation', { operationId: 'getOwner', params: { name } });
          for (const result of [hidden, outside]) {
            if (result.isError) {
              expect(errorText(result)).toContain("can't be reached with these arguments");
            } else {
              // the percent sign is encoded, so the value arrives as a name
              expect(result.structuredContent.body.operationId).toMatch(/^getOwner(Profile)?$/);
            }
          }
        }
        for (const name of ['..', '.']) {
          const result = await callTool(server, 'call_read_operation', {
            operationId: 'getOwnerProfile',
            params: { name },
          });
          expect(errorText(result)).toContain("can't be reached with these arguments");
        }
      }
      expect(handled.map((request) => request.operationId).filter((id) => !/^getOwner(Profile)?$/.test(id))).toEqual(
        [],
      );
    });

    test('M5: a string body is a JSON string, not JSON source', async () => {
      const { mcp, handled } = await setupMore();
      const source = JSON.stringify({ name: 'Odie', type: 'dog', extra: true });
      const result = await callTool(mcp, 'call_write_operation', { operationId: 'createPet', body: source });
      expect(errorText(result)).toContain('- body: must be object');
      expect(handled).toEqual([]);
    });

    test('M5: form bodies are sent only in a shape parsers agree on', async () => {
      const { mcp, handled } = await setupMore();
      const call = (body: unknown) => callTool(mcp, 'call_write_operation', { operationId: 'createPetForm', body });
      // a string would be sent as it is, and validated as something else
      expect(errorText(await call('{"name":"&role=admin&name=x"}'))).toContain(
        '"body" must be an object of form fields',
      );
      expect(errorText(await call({ name: 'Odie', 'role[]': 'admin' }))).toContain(
        'Form field "role[]" can\'t be sent',
      );
      expect(errorText(await call({ name: { first: 'Odie' } }))).toContain('Form field "name" can\'t be sent');
      expect(errorText(await call({ name: 'Odie', constructor: 'x' }))).toContain('Form field "constructor"');
      expect(errorText(await call({ name: 'Odie', role: 'admin' }))).toContain('must NOT have additional properties');
      expect(handled).toEqual([]);

      const sent = await call({ name: 'O&die=1' });
      expect(sent.structuredContent.status).toBe(200);
      expect(handled).toEqual([{ operationId: 'createPetForm', body: { name: 'O&die=1' }, query: {} }]);
    });

    test('M5: validates JSON bodies of media types other than application/json', async () => {
      const { mcp, handled } = await setupMore();
      const call = (body: unknown) =>
        callTool(mcp, 'call_write_operation', { operationId: 'patchPet', params: { id: 1 }, body });
      expect(errorText(await call({ name: 5, type: 'dog' }))).toContain('- body.name: must be string');
      expect(errorText(await call({ name: 'Odie', type: 'dog', role: 'admin' }))).toContain(
        '- body.role: must NOT have additional properties',
      );
      expect(errorText(await call(undefined))).toContain('- body: must have required property');
      expect(handled).toEqual([]);

      const valid = await call({ name: 'Odie', type: 'dog' });
      expect(valid.structuredContent.status).toBe(200);
      expect(handled[0]).toMatchObject({ operationId: 'patchPet', body: { name: 'Odie', type: 'dog' } });
    });

    test('bodies of other media types are text', async () => {
      const { mcp, handled } = await setupMore();
      const refused = await callTool(mcp, 'call_write_operation', { operationId: 'createNote', body: { a: 1 } });
      expect(errorText(refused)).toBe('"body" must be a string for createNote (text/plain).');
      const sent = await callTool(mcp, 'call_write_operation', { operationId: 'createNote', body: 'hello' });
      expect(sent.structuredContent.status).toBe(200);
      expect(handled).toEqual([{ operationId: 'createNote', body: 'hello', query: {} }]);
    });

    test('M5: query keys that parsers drop or restructure are not sent', async () => {
      const { mcp, handled } = await setupMore();
      const queries: any[] = [
        { constructor: 'evil' },
        { toString: '1' },
        JSON.parse('{"__proto__":"x"}'),
        { 'limit[]': 1 },
        { 'tags[constructor]': 'x' },
        { tags: [{ constructor: 'x' }] },
        { limit: { 'a[b]': 1 } },
      ];
      for (const query of queries) {
        const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPets', query });
        expect(errorText(result)).toMatch(/^Query parameter ".*" can't be sent\./);
      }
      expect(handled).toEqual([]);
    });

    test("M6: arguments that can't be encoded are tool errors, without engine messages", async () => {
      const { mcp } = await setupMore();
      const surrogate = await callTool(mcp, 'call_read_operation', {
        operationId: 'getOwner',
        params: { name: '\ud800' },
      });
      expect(errorText(surrogate)).toBe("The arguments for getOwner can't be turned into a request.");
      const missing = await callTool(mcp, 'call_read_operation', { operationId: 'getOwner' });
      expect(errorText(missing)).toContain('Missing path parameter "name" for getOwner');
    });
  });

  describe('credentials', () => {
    test('forwards the credentials of the caller, so security handlers decide', async () => {
      const { mcp, seen } = await setup();
      const args = { operationId: 'getOwner', params: { name: 'jon' } };
      const allowed = await callTool(mcp, 'call_read_operation', args, { Authorization: 'Bearer good-token' });
      expect(allowed.structuredContent).toMatchObject({ status: 200, body: { name: 'jon', user: 'jon' } });

      const denied = await callTool(mcp, 'call_read_operation', args, { authorization: 'Bearer bad-token' });
      expect(denied.isError).toBe(true);
      expect(denied.structuredContent).toMatchObject({ status: 401, body: { message: 'unauthorized' } });
      // M4: the challenge of the API is not passed to the model
      expect(denied.structuredContent.headers['www-authenticate']).toBeUndefined();

      const anonymous = await callTool(mcp, 'call_read_operation', args);
      expect(anonymous.structuredContent.status).toBe(401);
      expect(seen[2].headers['authorization']).toBeUndefined();
    });

    test('derives the forwarded headers from the security schemes', async () => {
      const { mcp, seen } = await setup();
      await callTool(
        mcp,
        'call_read_operation',
        { operationId: 'getPets' },
        {
          authorization: 'Bearer good-token',
          'x-api-key': 'key-1',
          'x-other': 'not forwarded',
          cookie: 'session=1',
        },
      );
      expect(seen[0].headers).toMatchObject({ authorization: 'Bearer good-token', 'x-api-key': 'key-1' });
      expect(seen[0].headers['x-other']).toBeUndefined();
      expect(seen[0].headers['cookie']).toBeUndefined();
    });

    test('forwards the headers in forwardHeaders instead', async () => {
      const { mcp, seen } = await setup({ forwardHeaders: ['X-Tenant'] });
      await callTool(
        mcp,
        'call_read_operation',
        { operationId: 'getPets' },
        {
          authorization: 'Bearer good-token',
          'x-tenant': 'acme',
        },
      );
      expect(seen[0].headers['x-tenant']).toBe('acme');
      expect(seen[0].headers['authorization']).toBeUndefined();
    });

    test('M4: a tool call cannot set a header that carries credentials', async () => {
      const { mcp, seen } = await setup();
      for (const name of ['Authorization', 'x-api-key', 'cookie', 'host', 'x-forwarded-for', 'X-Forwarded-User']) {
        const result = await callTool(mcp, 'call_read_operation', {
          operationId: 'getPets',
          headers: { [name]: 'stolen' },
        });
        expect(errorText(result)).toBe(
          `Unknown header "${name}" for getPets. Its header parameters are: x-request-id.`,
        );
      }
      const none = await callTool(mcp, 'call_read_operation', {
        operationId: 'getPetById',
        params: { id: 1 },
        headers: { a: 'b' },
      });
      expect(errorText(none)).toBe('Unknown header "a" for getPetById. It has no header parameters.');
      expect(seen).toEqual([]);
    });

    test('M4: only passes on response headers that are documented or harmless', async () => {
      const { mcp } = await setup();
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPets' });
      expect(Object.keys(result.structuredContent.headers).sort()).toEqual(['content-type', 'etag', 'x-total-count']);
      expect(result.content[0].text).not.toContain('secret');
    });
  });

  describe('classification', () => {
    const accessOf = async (mcp: McpServer) => {
      const result = await callTool(mcp, 'search_operations', { limit: 50 });
      return Object.fromEntries(
        result.structuredContent.operations.map((operation: any) => [operation.operationId, operation.access]),
      );
    };

    test('follows the HTTP method, unless x-mcp says otherwise', async () => {
      const { mcp } = await setup({ access: 'read-write' });
      expect(await accessOf(mcp)).toEqual({
        getPets: 'read',
        createPet: 'write',
        searchPets: 'read',
        getPetById: 'read',
        replacePet: 'write',
        deletePetById: 'write',
        getOwner: 'read',
        getCurrentOwner: 'read',
        getCategories: 'read',
        getBig: 'read',
      });
    });

    test('the most specific x-mcp extension wins', async () => {
      const definition = createDefinition();
      // an allowlist: nothing is exposed until it opts in
      definition['x-mcp'] = { access: 'none' };
      definition.paths['/pets']['x-mcp'] = { access: 'read' };
      definition.paths['/pets'].post['x-mcp'] = { access: 'write', destructive: true, idempotent: true };
      definition.paths['/owners/me'].get['x-mcp'] = { access: 'write' };
      const { mcp } = await setup({ access: 'read-write' }, definition);
      expect(await accessOf(mcp)).toEqual({
        getPets: 'read',
        createPet: 'write',
        searchPets: 'read',
        getCurrentOwner: 'write',
      });
      const created = await callTool(mcp, 'describe_operation', { operationId: 'createPet' });
      expect(created.structuredContent).toMatchObject({ destructive: true, idempotent: true });
      // a GET that changes state is not assumed to be idempotent
      const owner = await callTool(mcp, 'describe_operation', { operationId: 'getCurrentOwner' });
      expect(owner.structuredContent).toMatchObject({ access: 'write', destructive: false, idempotent: false });
    });

    test('ignores x-mcp values it does not understand', async () => {
      const definition = createDefinition();
      definition.paths['/pets'].get['x-mcp'] = { access: 'admin', idempotent: 'yes' };
      definition.paths['/pets'].post['x-mcp'] = 'read';
      const { mcp } = await setup({ access: 'read-write' }, definition);
      expect(await accessOf(mcp)).toMatchObject({ getPets: 'read', createPet: 'write' });
    });

    describe('M3: what other tools read from x-mcp as off', () => {
      // hides for good: nothing more specific brings the operation back
      const hiding: [string, unknown][] = [
        ['{ hide: true } (Redocly)', { hide: true }],
        ['{ apiCalls: { hide: true } } (Redocly)', { apiCalls: { hide: true } }],
        ['{ docs: { hide: true } } (Redocly, deprecated)', { docs: { hide: true } }],
        ['{ skip: true } (oapi-codegen-dd)', { skip: true }],
        ['{ hide: true, access: read }', { hide: true, access: 'read' }],
        ['{ hide: true, enabled: true }', { hide: true, enabled: true }],
      ];
      // switches: the most specific one decides
      const off: [string, unknown][] = [
        ['false (openapi-mcp-generator, mcp-from-openapi)', false],
        ['"false"', 'false'],
        ['" False "', ' False '],
        ['"no"', 'no'],
        ['"off"', 'off'],
        ['"0"', '0'],
        ['{ enabled: false } (mcp-from-openapi)', { enabled: false }],
        ['{ enabled: false, access: read }', { enabled: false, access: 'read' }],
      ];
      const none: [string, unknown][] = [['{ access: none }', { access: 'none' }]];
      const all = [...hiding, ...off, ...none];

      const expectHidden = async (mcp: McpServer, seen: unknown[], operationId: string, tool: string, args = {}) => {
        const found = await callTool(mcp, 'search_operations', { limit: 50 });
        expect(operationIds(found)).not.toContain(operationId);
        const described = await callTool(mcp, 'describe_operation', { operationId });
        expect(errorText(described)).toMatch(new RegExp(`^Unknown operation ${operationId}`));
        const called = await callTool(mcp, tool, { operationId, ...args });
        expect(errorText(called)).toMatch(new RegExp(`^Unknown operation ${operationId}`));
        expect(seen).toEqual([]);
      };
      const newPet = { body: { name: 'Odie', type: 'dog' } };

      test.each(all)('x-mcp: %s on an operation hides it', async (_name, value) => {
        const definition = createDefinition();
        definition.paths['/pets'].get['x-mcp'] = value;
        definition.paths['/pets'].post['x-mcp'] = value;
        const { mcp, seen } = await setup({ access: 'read-write' }, definition);
        await expectHidden(mcp, seen, 'getPets', 'call_read_operation');
        await expectHidden(mcp, seen, 'createPet', 'call_write_operation', newPet);
        // and nothing else
        expect(await accessOf(mcp)).toMatchObject({ getPetById: 'read', searchPets: 'read' });
      });

      test.each(all)('x-mcp: %s on a path item hides its operations', async (_name, value) => {
        const definition = createDefinition();
        definition.paths['/pets']['x-mcp'] = value;
        const { mcp, seen } = await setup({ access: 'read-write' }, definition);
        await expectHidden(mcp, seen, 'getPets', 'call_read_operation');
        await expectHidden(mcp, seen, 'createPet', 'call_write_operation', newPet);
        expect(await accessOf(mcp)).toMatchObject({ getPetById: 'read' });
      });

      test.each(all)('x-mcp: %s on the document root hides every operation', async (_name, value) => {
        const definition = createDefinition();
        definition['x-mcp'] = value;
        // searchPets says access: read in the definition. That only brings it back under access: none
        delete definition.paths['/pets/search'].post['x-mcp'];
        const { mcp, seen } = await setup({ access: 'read-write' }, definition);
        expect(await accessOf(mcp)).toEqual({});
        await expectHidden(mcp, seen, 'getPets', 'call_read_operation');
      });

      test.each(all)('x-mcp: %s in info hides every operation', async (_name, value) => {
        const definition = createDefinition();
        definition.info['x-mcp'] = value;
        delete definition.paths['/pets/search'].post['x-mcp'];
        const { mcp, seen } = await setup({ access: 'read-write' }, definition);
        expect(await accessOf(mcp)).toEqual({});
        await expectHidden(mcp, seen, 'createPet', 'call_write_operation', newPet);
      });

      test.each(all)('x-mcp: %s hides with one call tool too', async (_name, value) => {
        const definition = createDefinition();
        definition.paths['/pets'].get['x-mcp'] = value;
        const { mcp, seen } = await setup({ access: 'read-write', split: false }, definition);
        await expectHidden(mcp, seen, 'getPets', 'call_operation');
      });

      test.each(hiding)('x-mcp: %s is not undone by anything more specific', async (_name, value) => {
        for (const undo of [true, 'true', { enabled: true }, { hide: false }, { access: 'read' }]) {
          const definition = createDefinition();
          definition['x-mcp'] = value;
          definition.paths['/pets']['x-mcp'] = undo;
          definition.paths['/pets'].get['x-mcp'] = undo;
          const { mcp, seen } = await setup({ access: 'read-write' }, definition);
          await expectHidden(mcp, seen, 'getPets', 'call_read_operation');
        }
      });

      test.each(off)(
        'x-mcp: %s is undone by a more specific switch, the way its tool does it',
        async (_name, value) => {
          for (const on of [true, 'true', ' Yes ', 'on', '1', { enabled: true }]) {
            // on the operation, under a root that is off
            const definition = createDefinition();
            definition['x-mcp'] = value;
            definition.paths['/pets'].get['x-mcp'] = on;
            delete definition.paths['/pets/search'].post['x-mcp'];
            const { mcp } = await setup({ access: 'read-write' }, definition);
            expect(await accessOf(mcp)).toEqual({ getPets: 'read' });

            // on the path item, under a root that is off: the HTTP method classifies
            const paths = createDefinition();
            paths['x-mcp'] = value;
            paths.paths['/pets']['x-mcp'] = on;
            delete paths.paths['/pets/search'].post['x-mcp'];
            const byPath = await setup({ access: 'read-write' }, paths);
            // unless the root also says what the operations are
            const fromRoot = (value as any)?.access;
            expect(await accessOf(byPath.mcp)).toEqual({ getPets: 'read', createPet: fromRoot ?? 'write' });
          }
        },
      );

      test.each(off)('x-mcp: %s is not undone by access alone', async (_name, value) => {
        const definition = createDefinition();
        definition['x-mcp'] = value;
        // other tools don't read access: for them this operation is still off
        definition.paths['/pets'].get['x-mcp'] = { access: 'read' };
        definition.paths['/pets'].post['x-mcp'] = { enabled: true, access: 'read' };
        delete definition.paths['/pets/search'].post['x-mcp'];
        const { mcp, seen } = await setup({ access: 'read-write' }, definition);
        expect(await accessOf(mcp)).toEqual({ createPet: 'read' });
        await expectHidden(mcp, seen, 'getPets', 'call_read_operation');
      });

      test('a more specific switch that is off wins over one that is on', async () => {
        const definition = createDefinition();
        definition['x-mcp'] = true;
        definition.paths['/pets']['x-mcp'] = { enabled: true };
        definition.paths['/pets'].get['x-mcp'] = false;
        const { mcp, seen } = await setup({ access: 'read-write' }, definition);
        await expectHidden(mcp, seen, 'getPets', 'call_read_operation');
        expect(await accessOf(mcp)).toMatchObject({ createPet: 'write', getPetById: 'read' });
      });

      test('access: none is undone by a more specific access, as before', async () => {
        const definition = createDefinition();
        definition['x-mcp'] = { access: 'none' };
        definition.paths['/pets'].get['x-mcp'] = { access: 'read' };
        delete definition.paths['/pets/search'].post['x-mcp'];
        const { mcp } = await setup({ access: 'read-write' }, definition);
        expect(await accessOf(mcp)).toEqual({ getPets: 'read' });
      });

      test('an x-mcp written next to the $ref of a path item counts, in quick mode too', async () => {
        for (const value of [false, { hide: true }, { enabled: false }, { access: 'none' }]) {
          for (const quick of [true, false]) {
            const definition = createDefinition();
            definition['x-shared'] = { pets: definition.paths['/pets'] };
            definition.paths['/pets'] = { $ref: '#/x-shared/pets', 'x-mcp': value };
            const { mcp, seen } = await setup({ access: 'read-write' }, definition, quick);
            await expectHidden(mcp, seen, 'getPets', 'call_read_operation');
            await expectHidden(mcp, seen, 'createPet', 'call_write_operation', newPet);
            expect(await accessOf(mcp)).toMatchObject({ getPetById: 'read' });
          }
        }
      });

      test('the classify option still has the last word', async () => {
        const definition = createDefinition();
        definition.paths['/pets'].get['x-mcp'] = false;
        definition.paths['/pets/{id}'].get['x-mcp'] = { hide: true };
        const { mcp } = await setup(
          { access: 'read-write', classify: (operation) => (operation.operationId === 'getPets' ? 'read' : undefined) },
          definition,
        );
        const access = await accessOf(mcp);
        expect(access.getPets).toBe('read');
        expect(access.getPetById).toBeUndefined();
      });

      test('values that switch nothing off are left alone', async () => {
        const definition = createDefinition();
        definition['x-mcp'] = {
          protocolVersion: '2025-06-18',
          capabilities: { tools: true },
          tools: [{ name: 'hide' }],
        };
        definition.paths['/pets'].get['x-mcp'] = { hide: false, enabled: true };
        definition.paths['/pets'].post['x-mcp'] = true;
        definition.paths['/pets/{id}'].get['x-mcp'] = {
          hide: 'true',
          enabled: 0,
          hidden: true,
          disabled: true,
          skip: 1,
        };
        definition.paths['/pets/{id}'].put['x-mcp'] = 'maybe';
        definition.paths['/pets/{id}'].delete['x-mcp'] = 0;
        const { mcp } = await setup({ access: 'read-write' }, definition);
        expect(await accessOf(mcp)).toMatchObject({
          getPets: 'read',
          createPet: 'write',
          getPetById: 'read',
          replacePet: 'write',
          deletePetById: 'write',
        });
      });
    });

    test('M2: the classify option overrides the definition', async () => {
      const { mcp, seen } = await setup({
        access: 'read-write',
        classify: (operation) => {
          if (operation.operationId === 'searchPets') return 'write';
          if (operation.operationId === 'getBig') return 'none';
          if (operation.operationId === 'createPet') return 'read';
          return undefined;
        },
      });
      const access = await accessOf(mcp);
      expect(access).toMatchObject({ searchPets: 'write', createPet: 'read', getPets: 'read' });
      expect(access.getBig).toBeUndefined();
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'searchPets', body: {} });
      expect(errorText(result)).toBe('searchPets is a write operation. Use call_write_operation.');
      expect(seen).toEqual([]);
    });
  });

  describe('oauth', () => {
    const oauth = {
      resource: 'https://api.example.com/mcp',
      authorizationServers: ['https://auth.example.com'],
      scopesSupported: ['pets:read', 'pets:write'],
    };
    const challenge =
      'Bearer resource_metadata="https://api.example.com/.well-known/oauth-protected-resource/mcp", scope="pets:read pets:write"';

    test('exposes the protected resource metadata', async () => {
      const { mcp } = await setup({ oauth });
      expect(mcp.protectedResourceMetadataPath).toBe('/.well-known/oauth-protected-resource/mcp');
      expect(mcp.protectedResourceMetadata).toEqual({
        resource: 'https://api.example.com/mcp',
        authorization_servers: ['https://auth.example.com'],
        scopes_supported: ['pets:read', 'pets:write'],
        bearer_methods_supported: ['header'],
      });
      const res = await mcp.handleRequest({
        method: 'GET',
        headers: {},
        path: '/.well-known/oauth-protected-resource/mcp?x=1',
      });
      expect(res).toMatchObject({ status: 200, body: mcp.protectedResourceMetadata });
      expect((await mcp.handleRequest({ method: 'GET', headers: {}, path: '/mcp' })).status).toBe(405);

      const without = await setup();
      expect(without.mcp.protectedResourceMetadata).toBeUndefined();
      expect(without.mcp.protectedResourceMetadataPath).toBeUndefined();
    });

    test('challenges requests without a token', async () => {
      const { mcp } = await setup({ oauth });
      const res = await rpc(mcp, 'tools/list');
      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toBe(challenge);
    });

    test('challenges when the API answers a call with 401', async () => {
      const { mcp } = await setup({ oauth });
      const call = { name: 'call_read_operation', arguments: { operationId: 'getOwner', params: { name: 'jon' } } };
      const expired = await rpc(mcp, 'tools/call', call, { authorization: 'Bearer expired-token' });
      expect(expired.status).toBe(401);
      expect(expired.headers['www-authenticate']).toBe(challenge);

      const valid = await rpc(mcp, 'tools/call', call, { authorization: 'Bearer good-token' });
      expect(valid.status).toBe(200);
      expect(valid.body.result.structuredContent.body).toEqual({ name: 'jon', user: 'jon' });
    });
  });

  describe('mounting', () => {
    const post = async (url: string, body: unknown, headers: { [name: string]: string } = {}) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
      return {
        status: res.status,
        headers: res.headers,
        body: res.status === 202 ? undefined : ((await res.json()) as any),
      };
    };
    const call = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'call_read_operation', arguments: { operationId: 'getPetById', params: { id: 1 } } },
    };

    const listen = (listener: http.RequestListener) =>
      new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
        const server = http.createServer(listener);
        server.listen(0, '127.0.0.1', () =>
          resolve({
            url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
            close: () => new Promise((done) => server.close(() => done())),
          }),
        );
      });

    test('node: as Express middleware, after a body parser', async () => {
      const { app } = await setup();
      const server = await listen(app);
      try {
        const res = await post(`${server.url}/mcp`, call);
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('application/json');
        expect(res.body.result.structuredContent.body).toEqual({ id: 1, name: 'Garfield', type: 'cat' });
        expect((await post(`${server.url}/mcp`, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(
          202,
        );
        expect((await fetch(`${server.url}/mcp`)).status).toBe(405);
        // the API itself is still served
        expect(await (await fetch(`${server.url}/pets/1`)).json()).toEqual({ id: 1, name: 'Garfield', type: 'cat' });
      } finally {
        await server.close();
      }
    });

    test('node: as a plain request listener, reading the body itself', async () => {
      const { mcp } = await setup();
      const server = await listen(mcp.node);
      try {
        const res = await post(server.url, call);
        expect(res.body.result.structuredContent.status).toBe(200);
        const invalid = await post(server.url, 'not json');
        expect(invalid.status).toBe(400);
        expect(invalid.body.error.code).toBe(-32700);
        const large = await post(server.url, JSON.stringify({ padding: 'x'.repeat(5 * 1024 * 1024) }));
        expect(large.status).toBe(413);
      } finally {
        await server.close();
      }
    });

    test('node: answers when the body was already read by something else', async () => {
      const { mcp } = await setup();
      const server = await listen((req, res) => {
        // drains the stream without leaving a body on the request
        req.resume();
        req.on('end', () => mcp.node(req, res));
      });
      try {
        const res = await post(server.url, call);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe(-32700);
      } finally {
        await server.close();
      }
    });

    test('node: serves the protected resource metadata', async () => {
      const { mcp } = await setup({
        oauth: { resource: 'https://api.example.com/mcp', authorizationServers: ['https://auth.example.com'] },
      });
      const app = express();
      app.get(mcp.protectedResourceMetadataPath as string, mcp.node);
      const server = await listen(app);
      try {
        const res = await fetch(`${server.url}/.well-known/oauth-protected-resource/mcp`);
        expect(await res.json()).toEqual(mcp.protectedResourceMetadata);
      } finally {
        await server.close();
      }
    });

    test('fetch: handles fetch requests', async () => {
      const { mcp } = await setup();
      const res = await mcp.fetch(
        new Request('https://api.example.com/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(call),
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/json');
      expect(((await res.json()) as any).result.structuredContent.body).toEqual({
        id: 1,
        name: 'Garfield',
        type: 'cat',
      });

      const notification = await mcp.fetch(
        new Request('https://api.example.com/mcp', {
          method: 'POST',
          body: JSON.stringify({ jsonrpc: '2.0', method: 'x' }),
        }),
      );
      expect(notification.status).toBe(202);
      expect(await notification.text()).toBe('');
      expect((await mcp.fetch(new Request('https://api.example.com/mcp'))).status).toBe(405);
    });

    test('handleRequest: in a Fastify route, calling the Fastify app', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition(), strict: true });
      api.register({
        getPetById: (c: Context, _req: any, reply: any) => reply.code(200).send({ id: Number(c.request.params.id) }),
        notFound: (_c: Context, _req: any, reply: any) => reply.code(404).send({ message: 'not found' }),
      });
      await api.init();
      const fastify = Fastify();
      const mcp = createMcpServer(api, { app: fastify });
      fastify.post('/mcp', async (req, reply) => {
        const res = await mcp.handleRequest({ method: req.method, headers: req.headers, body: req.body });
        return reply.code(res.status).headers(res.headers).send(res.body);
      });
      fastify.route({
        method: ['GET', 'POST', 'PUT', 'DELETE'],
        url: '/*',
        handler: (req, reply) =>
          api.handleRequest(
            { method: req.method, path: req.url, body: req.body, headers: req.headers as any },
            req,
            reply,
          ),
      });
      const res = await fastify.inject({ method: 'POST', url: '/mcp', payload: call });
      expect(res.statusCode).toBe(200);
      expect(res.json().result.structuredContent).toMatchObject({ status: 200, body: { id: 1 } });
      await fastify.close();
    });

    test('lambda: handles API Gateway events, and calls the Lambda handler of the API', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition(), strict: true });
      api.register({
        getPetById: (c: Context) => ({ statusCode: 200, body: JSON.stringify({ id: Number(c.request.params.id) }) }),
        getOwner: (c: Context) => ({ statusCode: 200, body: JSON.stringify({ user: c.security.jwt.user }) }),
        notFound: () => ({ statusCode: 404, body: JSON.stringify({ message: 'not found' }) }),
        unauthorizedHandler: () => ({ statusCode: 401, body: JSON.stringify({ message: 'unauthorized' }) }),
      });
      api.registerSecurityHandler('jwt', (c: Context) =>
        c.request.headers['authorization'] === 'Bearer good-token' ? { user: 'jon' } : false,
      );
      await api.init();
      const apiHandler = async (event: any) =>
        api.handleRequest({ method: event.httpMethod, path: event.path, body: event.body, headers: event.headers });
      const mcp = createMcpServer(api, { app: lambda(apiHandler) });
      const handler = async (event: any) => (event.path === '/mcp' ? mcp.lambda(event) : apiHandler(event));

      const res = await handler({ httpMethod: 'POST', path: '/mcp', headers: {}, body: JSON.stringify(call) });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/json');
      expect(JSON.parse(res.body).result.structuredContent).toMatchObject({ status: 200, body: { id: 1 } });

      // payload format 2.0, with a base64 body
      const owner = {
        ...call,
        params: { name: 'call_read_operation', arguments: { operationId: 'getOwner', params: { name: 'jon' } } },
      };
      const v2 = await mcp.lambda({
        version: '2.0',
        rawPath: '/mcp',
        requestContext: { http: { method: 'POST' } },
        headers: { authorization: 'Bearer good-token' },
        body: Buffer.from(JSON.stringify(owner)).toString('base64'),
        isBase64Encoded: true,
      });
      expect(JSON.parse(v2.body).result.structuredContent.body).toEqual({ user: 'jon' });

      const notification = await mcp.lambda({
        httpMethod: 'POST',
        path: '/mcp',
        headers: {},
        body: '{"jsonrpc":"2.0","method":"x"}',
      });
      expect(notification).toEqual({ statusCode: 202, headers: {}, body: '' });
    });

    test('transformResponse: without an app', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition(), strict: true });
      api.register({ getPetById: (c: Context) => ({ status: 200, body: { id: Number(c.request.params.id) } }) });
      await api.init();
      const mcp = createMcpServer(api, {
        transformResponse: (result) => ({
          status: result.status,
          headers: { 'content-type': 'application/json' },
          body: result.body,
        }),
      });
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPetById', params: { id: 3 } });
      expect(result.structuredContent).toMatchObject({ status: 200, body: { id: 3 } });
    });

    test('basePath: when the app serves the API under another path', async () => {
      const api = new OpenAPIBackend({ definition: createDefinition(), strict: true });
      api.register({
        getPetById: (c: Context, _req: any, res: express.Response) => res.json({ id: Number(c.request.params.id) }),
      });
      await api.init();
      const app = express();
      app.use('/api/v1', (req, res) =>
        api.handleRequest({ method: req.method, path: req.path, headers: req.headers as any }, req, res),
      );
      const mcp = createMcpServer(api, { app, basePath: '/api/v1' });
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'getPetById', params: { id: 4 } });
      expect(result.structuredContent).toMatchObject({ status: 200, body: { id: 4 } });
    });
  });

  describe('with the official MCP client', () => {
    const connect = async (
      options: McpServerOptions,
      clientOptions: any,
      requestHeaders: { [name: string]: string } = {},
    ) => {
      const { app } = await setup(options);
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
      // the official client is an ES module
      const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
      const client = new Client({ name: 'test-client', version: '1.0.0' }, clientOptions);
      await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: requestHeaders } }));
      return {
        client,
        close: async () => {
          await client.close();
          await new Promise<void>((resolve) => server.close(() => resolve()));
        },
      };
    };

    const modes: [string, any][] = [
      ['a stateless client (2026-07-28)', { versionNegotiation: { mode: { pin: '2026-07-28' } } }],
      ['a client that probes for the revision', { versionNegotiation: { mode: 'auto' } }],
      ['a client that starts with initialize', {}],
    ];

    test.each(modes)('%s searches, describes and calls', async (_name, clientOptions) => {
      const { client, close } = await connect({ access: 'read-write' }, clientOptions, {
        authorization: 'Bearer good-token',
      });
      try {
        expect(client.getServerVersion()).toMatchObject({ name: 'Pet Store', version: '1.2.3' });
        expect(client.getServerCapabilities()).toMatchObject({ tools: {} });

        const { tools } = await client.listTools();
        expect(tools.map((tool) => tool.name)).toEqual([
          'search_operations',
          'describe_operation',
          'call_read_operation',
          'call_write_operation',
        ]);

        const search: any = await client.callTool({ name: 'search_operations', arguments: { query: 'owner' } });
        expect(search.structuredContent.operations[0].operationId).toBe('getOwner');

        const describe: any = await client.callTool({
          name: 'describe_operation',
          arguments: { operationId: 'getOwner' },
        });
        expect(describe.structuredContent.callWith).toBe('call_read_operation');

        const read: any = await client.callTool({
          name: 'call_read_operation',
          arguments: { operationId: 'getOwner', params: { name: 'jon' } },
        });
        expect(read.structuredContent).toMatchObject({ status: 200, body: { name: 'jon', user: 'jon' } });

        const write: any = await client.callTool({
          name: 'call_write_operation',
          arguments: { operationId: 'createPet', body: { name: 'Odie', type: 'dog' } },
        });
        expect(write.structuredContent).toMatchObject({ status: 201, body: { name: 'Odie' } });

        const refused: any = await client.callTool({
          name: 'call_read_operation',
          arguments: { operationId: 'createPet', body: { name: 'Odie', type: 'dog' } },
        });
        expect(refused.isError).toBe(true);
        expect(refused.content[0].text).toBe('createPet is a write operation. Use call_write_operation.');

        const notFound: any = await client.callTool({
          name: 'call_read_operation',
          arguments: { operationId: 'getPetById', params: { id: 99 } },
        });
        expect(notFound.isError).toBe(true);
        expect(notFound.structuredContent.status).toBe(404);
      } finally {
        await close();
      }
    });
  });
});

describe('createMcpServer: what a second review found', () => {
  const ok = { 200: { description: 'ok' } };
  const pathParam = (name: string) => ({ name, in: 'path', required: true, schema: { type: 'string' } });
  const object = (properties: object, required: string[] = []) => ({
    type: 'object',
    additionalProperties: false,
    required,
    properties,
  });
  const body = (content: { [mediaType: string]: object }) => ({
    required: true,
    content: Object.fromEntries(Object.entries(content).map(([type, schema]) => [type, { schema }])),
  });

  const hardDefinition = (): any => ({
    openapi: '3.1.0',
    info: { title: 'Hard', version: '1.0.0' },
    paths: {
      '/owners/{name}': { get: { operationId: 'getOwner', parameters: [pathParam('name')], responses: ok } },
      '/owners/me': { get: { operationId: 'getMe', 'x-mcp': { access: 'none' }, responses: ok } },
      '/owners/purge': { get: { operationId: 'purgeOwners', 'x-mcp': { access: 'write' }, responses: ok } },
      '/dup/{id}': { get: { operationId: 'dup', parameters: [pathParam('id')], responses: ok } },
      '/dup/special': { get: { operationId: 'dup', 'x-mcp': { access: 'none' }, responses: ok } },
      '/items': {
        get: {
          operationId: 'listItems',
          parameters: [
            { name: 'ids', in: 'query', schema: { type: 'array', items: { type: 'string' } } },
            {
              name: 'filter',
              in: 'query',
              content: { 'application/json': { schema: object({ q: { type: 'string' } }) } },
            },
            { name: 'x-code', in: 'header', schema: { type: 'string', minLength: 3 } },
          ],
          responses: ok,
        },
        post: {
          operationId: 'createItem',
          requestBody: body({ 'application/json; charset=utf-8': object({ size: { type: 'number' } }, ['size']) }),
          responses: ok,
        },
      },
      '/items/query': {
        get: { operationId: 'queryItems', requestBody: body({ 'application/json': object({}) }), responses: ok },
      },
      '/forms': {
        post: {
          operationId: 'twoForms',
          requestBody: body({
            'application/x-www-form-urlencoded': object({ a: { type: 'string' } }, ['a']),
            'multipart/form-data': object({ b: { type: 'string' } }, ['b']),
          }),
          responses: ok,
        },
      },
      '/multipart': {
        post: {
          operationId: 'multipart',
          requestBody: body({ 'multipart/form-data': object({ note: { type: 'string', maxLength: 3 } }) }),
          responses: ok,
        },
      },
      '/uploads': {
        post: {
          operationId: 'upload',
          requestBody: body({
            'application/vnd.upload+json': object({ file: { type: 'string', format: 'binary' } }, ['file']),
          }),
          responses: ok,
        },
      },
      '/patches': {
        post: {
          operationId: 'patchOrForm',
          requestBody: body({
            'application/merge-patch+json': object({ name: { type: 'string' } }),
            'application/x-www-form-urlencoded': object({ other: { type: 'string' } }, ['other']),
          }),
          responses: ok,
        },
      },
    },
  });

  const setupHard = async (options: McpServerOptions = {}, definition = hardDefinition()) => {
    const sent: any[] = [];
    const api = new OpenAPIBackend({ definition, quick: true });
    await api.init();
    const mcp = createMcpServer(api, {
      access: 'read-write',
      app: {
        send: (request: any) => {
          sent.push(request);
          return { status: 200, headers: { 'content-type': 'application/json' }, body: '{"ok":true}' };
        },
      },
      ...options,
    });
    return { api, mcp, sent, definition };
  };
  const unreachable = (operationId: string) =>
    `${operationId} can't be reached with these arguments. Check the path parameters.`;

  describe('M1: routing', () => {
    test('a path that is another operation once the framework decodes it is not sent', async () => {
      const definition = hardDefinition();
      definition.paths['/owners/müller'] = {
        get: { operationId: 'getMueller', 'x-mcp': { access: 'none' }, responses: ok },
      };
      const handled: string[] = [];
      const api = new OpenAPIBackend({ definition, quick: true });
      api.registerHandler('notFound', () => new Response('not found', { status: 404 }));
      for (const operationId of ['getOwner', 'getMe', 'purgeOwners', 'getMueller']) {
        api.registerHandler(operationId, (c: Context) => {
          handled.push(operationId);
          return Response.json({ operationId, name: c.request.params.name });
        });
      }
      await api.init();
      // Hono hands the app a decoded path
      const app = {
        fetch: async (request: Request) =>
          api.handleRequest({
            method: request.method,
            path: decodeURI(new URL(request.url).pathname),
            headers: Object.fromEntries(request.headers),
          }),
      };
      const mcp = createMcpServer(api, { app });

      for (const name of ['me ', 'me\t', 'me\n', 'me\u00a0', 'purge ', 'purge\t', 'müller']) {
        const result = await callTool(mcp, 'call_read_operation', { operationId: 'getOwner', params: { name } });
        expect(errorText(result)).toBe(unreachable('getOwner'));
      }
      expect(handled).toEqual([]);

      // whitespace is only dropped at the end of the path, so this one stays what it is
      for (const name of ['jon', 'jon arbuckle', ' me', 'jürgen', 'a/b']) {
        const result = await callTool(mcp, 'call_read_operation', { operationId: 'getOwner', params: { name } });
        expect(result.structuredContent).toMatchObject({ status: 200, body: { operationId: 'getOwner', name } });
      }
      expect(handled).toEqual(Array(5).fill('getOwner'));
    });

    test('an operationId used twice: only the listed operation is reached', async () => {
      const { mcp, sent } = await setupHard();
      const hidden = await callTool(mcp, 'call_read_operation', { operationId: 'dup', params: { id: 'special' } });
      expect(errorText(hidden)).toBe(unreachable('dup'));
      expect(sent).toEqual([]);

      await callTool(mcp, 'call_read_operation', { operationId: 'dup', params: { id: 'other' } });
      expect(sent.map((request) => request.path)).toEqual(['/dup/other']);
    });

    test('a URL is not accepted as the app: tool calls stay in this process', async () => {
      const { api } = await setupHard();
      expect(() => createMcpServer(api, { app: 'http://127.0.0.1:9000' as any })).toThrow(/not a URL/);
      expect(() => createMcpServer(api, { app: new URL('http://127.0.0.1:9000') as any })).toThrow(TypeError);
    });

    test('a tool call never arrives at an MCP endpoint', async () => {
      const definition = hardDefinition();
      definition.paths['/{tenant}/search'] = {
        post: {
          operationId: 'searchTenant',
          'x-mcp': { access: 'read' },
          parameters: [pathParam('tenant')],
          requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
          responses: ok,
        },
      };
      definition.paths['/{tenant}/items'] = {
        delete: { operationId: 'deleteItems', parameters: [pathParam('tenant')], responses: ok },
      };
      const handled: string[] = [];
      const api = new OpenAPIBackend({ definition, quick: true });
      const respond = (c: Context, _req: express.Request, res: express.Response) => {
        handled.push(c.operation.operationId as string);
        return res.json({ marker: c.request.headers['x-openapi-backend-mcp-call'] });
      };
      api.register({ searchTenant: respond, deleteItems: respond });
      await api.init();
      const app = express();
      app.use(express.json());
      const mcp = createMcpServer(api, { app, access: 'read-write' });
      // mounted the way the README does it: every path under /mcp is the MCP endpoint
      app.use('/mcp', mcp.node);
      app.use((req, res) => api.handleRequest(req as any, req, res));

      const nested = await callTool(mcp, 'call_read_operation', {
        operationId: 'searchTenant',
        params: { tenant: 'mcp' },
        body: {
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: {
            name: 'call_write_operation',
            arguments: { operationId: 'deleteItems', params: { tenant: 'acme' } },
          },
        },
      });
      expect(nested.structuredContent).toMatchObject({ status: 403 });
      expect(nested.structuredContent.body.error.message).toBe('Forbidden: tool calls can not reach the MCP endpoint');
      expect(handled).toEqual([]);

      // the app sees the marker on tool calls, and the model can't set it
      const direct = await callTool(mcp, 'call_read_operation', {
        operationId: 'searchTenant',
        params: { tenant: 'acme' },
      });
      expect(direct.structuredContent.body).toEqual({ marker: '1' });
      expect(handled).toEqual(['searchTenant']);
    });
  });

  describe('M3: classify', () => {
    test('an operation classify() gives no usable answer for is hidden', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        // an async function returns a promise, which is not an answer
        const { mcp, sent } = await setupHard({ classify: (async () => 'none') as any });
        const found = await callTool(mcp, 'search_operations', {});
        expect(found.structuredContent).toMatchObject({ total: 0, operations: [] });
        const called = await callTool(mcp, 'call_read_operation', { operationId: 'listItems' });
        expect(errorText(called)).toMatch(/^Unknown operation listItems/);
        expect(sent).toEqual([]);
        // one warning per operation, however many requests there are
        const operations = new Set(warn.mock.calls.map(([message]) => String(message)));
        expect(warn.mock.calls.length).toBe(operations.size);
        expect(warn.mock.calls[0][0]).toContain(`classify() must return 'read', 'write', 'none' or undefined`);
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('M5: what is validated is what is sent', () => {
    test('numbers that are not finite are refused', async () => {
      const { mcp, sent } = await setupHard();
      // 1e999 is valid JSON
      const res = await mcp.handleRequest({
        method: 'POST',
        headers: {},
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"call_write_operation","arguments":{"operationId":"createItem","body":{"size":1e999}}}}',
      });
      expect(errorText((res.body as any).result)).toBe('Numbers in the arguments must be finite.');
      expect(sent).toEqual([]);
    });

    test('more query parameters than parsers read are refused', async () => {
      const { mcp, sent } = await setupHard();
      const ids = Array.from({ length: 1001 }, (_item, index) => `id${index}`);
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'listItems', query: { ids } });
      expect(errorText(result)).toBe(`listItems can't be sent more than 1000 query parameters.`);
      expect(sent).toEqual([]);
    });

    test('a JSON body is validated when its media type has parameters', async () => {
      const { mcp, sent } = await setupHard();
      const invalid = await callTool(mcp, 'call_write_operation', { operationId: 'createItem', body: { size: 'big' } });
      expect(errorText(invalid)).toContain('- body.size: must be number');
      const missing = await callTool(mcp, 'call_write_operation', { operationId: 'createItem' });
      expect(errorText(missing)).toContain('The arguments for createItem are not valid');
      expect(sent).toEqual([]);

      await callTool(mcp, 'call_write_operation', { operationId: 'createItem', body: { size: 2 } });
      expect(sent).toHaveLength(1);
      expect(sent[0].headers['content-type']).toBe('application/json; charset=utf-8');
      expect(sent[0].body).toBe('{"size":2}');
    });

    test('with two form media types, the body is validated as the one it is sent as', async () => {
      const { mcp, sent } = await setupHard();
      const other = await callTool(mcp, 'call_write_operation', { operationId: 'twoForms', body: { b: 'x' } });
      expect(errorText(other)).toContain('The arguments for twoForms are not valid');
      expect(sent).toEqual([]);

      await callTool(mcp, 'call_write_operation', { operationId: 'twoForms', body: { a: 'x' } });
      expect(sent).toHaveLength(1);
      expect(sent[0].headers['content-type']).toBe('application/x-www-form-urlencoded');
      expect(sent[0].body).toBe('a=x');
    });

    test('a JSON body next to a form media type is not validated as the form', async () => {
      const { mcp, sent } = await setupHard();
      await callTool(mcp, 'call_write_operation', { operationId: 'patchOrForm', body: { name: 'Odie' } });
      expect(sent).toHaveLength(1);
      expect(sent[0].headers['content-type']).toBe('application/merge-patch+json');

      const invalid = await callTool(mcp, 'call_write_operation', { operationId: 'patchOrForm', body: { name: 1 } });
      expect(errorText(invalid)).toContain('- body.name: must be string');
      expect(sent).toHaveLength(1);
    });

    test('header values are validated the way they arrive: trimmed', async () => {
      const { mcp, sent } = await setupHard();
      const padded = await callTool(mcp, 'call_read_operation', {
        operationId: 'listItems',
        headers: { 'x-code': 'a   ' },
      });
      expect(errorText(padded)).toContain('headers.x-code');
      expect(sent).toEqual([]);

      await callTool(mcp, 'call_read_operation', { operationId: 'listItems', headers: { 'x-code': '  abc ' } });
      expect(sent[0].headers['x-code']).toBe('abc');
    });

    test('multipart fields are validated with the line breaks they are sent with', async () => {
      const { mcp, sent } = await setupHard();
      // three characters here, four once the line break is CRLF
      const result = await callTool(mcp, 'call_write_operation', { operationId: 'multipart', body: { note: 'a\nb' } });
      expect(errorText(result)).toContain('- body.note:');
      expect(sent).toEqual([]);

      const named = await callTool(mcp, 'call_write_operation', { operationId: 'multipart', body: { 'no"te': 'a' } });
      expect(errorText(named)).toContain(`Form field "no"te" can't be sent.`);

      await callTool(mcp, 'call_write_operation', { operationId: 'multipart', body: { note: 'abc' } });
      expect(sent).toHaveLength(1);
      expect(sent[0].body.toString()).toContain('\r\n\r\nabc\r\n');
    });

    test('a body is not accepted for a GET operation', async () => {
      const { mcp, sent } = await setupHard();
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'queryItems', body: {} });
      expect(errorText(result)).toBe(`queryItems is a GET operation, which can't be sent a body.`);
      expect(sent).toEqual([]);
    });

    test('validating a body leaves the definition alone, and binary strings stay required in JSON', async () => {
      const { mcp, sent, api } = await setupHard();
      const schema = () =>
        (api.definition as any).paths['/uploads'].post.requestBody.content['application/vnd.upload+json'].schema;
      const missing = await callTool(mcp, 'call_write_operation', { operationId: 'upload', body: {} });
      expect(errorText(missing)).toContain(`must have required property 'file'`);
      expect(sent).toEqual([]);
      expect(schema().required).toEqual(['file']);
      expect(schema().properties.file.format).toBe('binary');

      await callTool(mcp, 'call_write_operation', { operationId: 'upload', body: { file: 'aGVsbG8=' } });
      expect(sent).toHaveLength(1);
    });

    test('a string for a JSON query parameter is a JSON string, and no parser message is passed on', async () => {
      const { mcp, sent } = await setupHard();
      const result = await callTool(mcp, 'call_read_operation', {
        operationId: 'listItems',
        query: { filter: '{"q":' },
      });
      const text = errorText(result);
      expect(text).toContain('- query.filter: must be object');
      expect(text).not.toMatch(/Unexpected|JSON input|position/);
      expect(sent).toEqual([]);

      await callTool(mcp, 'call_read_operation', { operationId: 'listItems', query: { filter: { q: 'cat' } } });
      expect(sent[0].query).toBe(`filter=${encodeURIComponent('{"q":"cat"}')}`);
    });
  });

  describe('M6: robustness', () => {
    const listen = (listener: http.RequestListener) =>
      new Promise<http.Server>((resolve) => {
        const server = http.createServer(listener);
        server.listen(0, '127.0.0.1', () => resolve(server));
      });

    test('a response without an end is cut off at the limit', async () => {
      const { api } = await setupHard();
      let closed = false;
      const mcp = createMcpServer(api, {
        maxResponseBytes: 1000,
        app: (req: http.IncomingMessage, res: http.ServerResponse) => {
          res.writeHead(200, { 'content-type': 'text/plain' });
          const timer = setInterval(() => res.write('x'.repeat(400)), 1);
          res.on('close', () => {
            closed = true;
            clearInterval(timer);
          });
        },
      });
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'listItems' });
      expect(result.structuredContent).toMatchObject({ status: 200, truncated: true, body: 'x'.repeat(1000) });
      expect(result.structuredContent.bytes).toBeUndefined();
      expect(result.structuredContent.note).toBe(
        'The response body is larger than 1000 bytes. Only the first 1000 are included, as text.',
      );
      await vi.waitFor(() => expect(closed).toBe(true));
    });

    test('a tool call does not wait for the API forever', async () => {
      const { api } = await setupHard();
      let closed = false;
      const mcp = createMcpServer(api, {
        timeout: 100,
        app: (req: http.IncomingMessage, res: http.ServerResponse) => {
          // never answers
          res.on('close', () => (closed = true));
        },
      });
      const result = await callTool(mcp, 'call_read_operation', { operationId: 'listItems' });
      expect(errorText(result)).toBe('listItems did not answer in 0.1 seconds. It may still complete.');
      await vi.waitFor(() => expect(closed).toBe(true));
    });

    test('a tool call is stopped when the client is gone', async () => {
      const { api } = await setupHard();
      let closed = false;
      const mcp = createMcpServer(api, {
        app: (req: http.IncomingMessage, res: http.ServerResponse) => {
          res.on('close', () => (closed = true));
        },
      });
      const gone = new AbortController();
      const pending = mcp.handleRequest({
        method: 'POST',
        headers: {},
        signal: gone.signal,
        body: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'call_read_operation', arguments: { operationId: 'listItems' } },
        },
      });
      setTimeout(() => gone.abort(), 50);
      const res = await pending;
      expect((res.body as any).result.isError).toBe(true);
      await vi.waitFor(() => expect(closed).toBe(true));
    });

    test('mcp.node does not reject when the response was started by something else', async () => {
      const { mcp } = await setupHard();
      let outcome: unknown = 'pending';
      const server = await listen((req, res) => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.write('started');
        Promise.resolve(mcp.node(req, res)).then(
          () => (outcome = 'resolved'),
          (error) => (outcome = error),
        );
      });
      try {
        const { port } = server.address() as AddressInfo;
        await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
        })
          .then((res) => res.text())
          .catch(() => undefined);
        await vi.waitFor(() => expect(outcome).toBe('resolved'));
      } finally {
        server.close();
      }
    });

    test('ids are strings or finite numbers, and null is not a notification', async () => {
      const { mcp } = await setupHard();
      for (const id of ['1e999', 'null', '{"a":1}', 'true']) {
        const res = await mcp.handleRequest({
          method: 'POST',
          headers: {},
          body: `{"jsonrpc":"2.0","id":${id},"method":"ping"}`,
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ id: null, error: { code: -32600 } });
      }
    });
  });

  describe('protocol', () => {
    test('initialize is not a method of 2026-07-28', async () => {
      const { mcp } = await setupHard();
      const stateless = await rpc(mcp, 'initialize', { protocolVersion: MCP_PROTOCOL_VERSION });
      expect(stateless.status).toBe(404);
      expect(stateless.body.error).toMatchObject({ code: -32601 });

      // the header alone says which revision the client speaks
      const headerOnly = await mcp.handleRequest({
        method: 'POST',
        headers: { 'mcp-protocol-version': MCP_PROTOCOL_VERSION },
        body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
      });
      expect(headerOnly.status).toBe(400);

      const { mcp: modernOnly } = await setupHard({ legacy: false });
      const res = await modernOnly.handleRequest({
        method: 'POST',
        headers: {},
        body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: MCP_PROTOCOL_VERSION } },
      });
      expect(res.status).toBe(404);
      expect((res.body as any).error.code).toBe(-32601);
    });

    test('2025-03-26 is not negotiated: it has batches, which are not taken', async () => {
      const { mcp } = await setupHard();
      const res = await mcp.handleRequest({
        method: 'POST',
        headers: {},
        body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      });
      expect((res.body as any).result.protocolVersion).toBe('2025-11-25');

      const header = await mcp.handleRequest({
        method: 'POST',
        headers: { 'mcp-protocol-version': '2025-03-26' },
        body: { jsonrpc: '2.0', id: 1, method: 'ping' },
      });
      expect(header.status).toBe(400);
      expect((header.body as any).error.data.supported).toEqual(['2026-07-28', '2025-11-25', '2025-06-18']);
    });
  });
});
