<span id="npm--fix-hidden-readme-header"></span>

<h1 align="center"><img alt="openapi-backend" src="https://github.com/openapistack/openapi-backend/raw/main/header.png" style="max-width:50rem"></h1>

[![CI](https://github.com/openapistack/openapi-backend/actions/workflows/ci.yml/badge.svg)](https://github.com/openapistack/openapi-backend/actions/workflows/ci.yml)
[![License](http://img.shields.io/:license-mit-blue.svg)](https://github.com/openapistack/openapi-backend/blob/main/LICENSE)
[![npm version](https://img.shields.io/npm/v/openapi-backend.svg)](https://www.npmjs.com/package/openapi-backend)
[![npm downloads](https://img.shields.io/npm/dw/openapi-backend.svg)](https://www.npmjs.com/package/openapi-backend)
![npm type definitions](https://img.shields.io/npm/types/openapi-backend.svg)
[![SBOM](https://img.shields.io/badge/SBOM-CycloneDX-blue)](https://github.com/openapistack/openapi-backend/blob/main/sbom/openapi-backend.cdx.json)
[![Buy me a coffee](https://img.shields.io/badge/donate-buy%20me%20a%20coffee-orange)](https://buymeacoff.ee/anttiviljami)

<p align="center"><b>Build, Validate, Route, Authenticate, and Mock using OpenAPI definitions.</b></p>

<p align="center">OpenAPI Backend is a Framework-agnostic middleware tool for building beautiful APIs with <a href="https://github.com/OAI/OpenAPI-Specification">OpenAPI Specification</a>.</p>

<p align="center"><i>Battle-tested in production. <a href="https://openapistack.co/users/">See who uses openapi-stack →</a></i></p>

## Features

- [x] Build APIs by describing them in [OpenAPI specification](https://github.com/OAI/OpenAPI-Specification/blob/master/versions/3.0.2.md)
- [x] Register handlers for [operationIds](https://github.com/OAI/OpenAPI-Specification/blob/master/versions/3.0.2.md#fixed-fields-8)
to route requests in your favourite Node.js backend
- [x] Use [JSON Schema](https://github.com/OAI/OpenAPI-Specification/blob/master/versions/3.0.2.md#data-types) to validate
API requests and/or responses. OpenAPI Backend uses the [AJV](https://ajv.js.org/) library under the hood for performant validation
- [x] Register Auth / Security Handlers for [OpenAPI Security Schemes](https://github.com/OAI/OpenAPI-Specification/blob/master/versions/3.0.0.md#securitySchemeObject)
to authorize API requests
- [x] Auto-mock API responses using [OpenAPI examples objects](https://github.com/OAI/OpenAPI-Specification/blob/master/versions/3.0.2.md#example-object)
or [JSON Schema definitions](https://github.com/OAI/OpenAPI-Specification/blob/master/versions/3.0.2.md#schema-object)
- [x] Built with TypeScript, types included
- [x] Optimised runtime routing and validation. **No generated code!**
- [x] OpenAPI 3.1 support
- [x] Built-in [MCP server](#mcp) that lets AI agents search, describe and call your API operations

## Documentation

**New!** OpenAPI Backend documentation is now found on [openapistack.co](https://openapistack.co)

https://openapistack.co/docs/openapi-backend/intro

## Quick Start

Full [example projects](https://github.com/openapistack/openapi-backend/tree/examples) included in the repo (on the `examples` branch)

```
npm install --save openapi-backend
```

```javascript
import OpenAPIBackend from 'openapi-backend';

// create api with your definition file or object
const api = new OpenAPIBackend({ definition: './petstore.yml' });

// register your framework specific request handlers here
api.register({
  getPets: (c, req, res) => res.status(200).json({ result: 'ok' }),
  getPetById: (c, req, res) => res.status(200).json({ result: 'ok' }),
  validationFail: (c, req, res) => res.status(400).json({ err: c.validation.errors }),
  notFound: (c, req, res) => res.status(404).json({ err: 'not found' }),
});

// initalize the backend
api.init();
```

### Express

```javascript
import express from 'express';

const app = express();
app.use(express.json());
app.use((req, res) => api.handleRequest(req, req, res));
app.listen(9000);
```

[See full Express example](https://github.com/openapistack/openapi-backend/tree/examples/express)

[See full Express TypeScript example](https://github.com/openapistack/openapi-backend/tree/examples/express-typescript)

### AWS Serverless (Lambda)

```javascript
// API Gateway Proxy handler
module.exports.handler = (event, context) =>
  api.handleRequest(
    {
      method: event.httpMethod,
      path: event.path,
      query: event.queryStringParameters,
      body: event.body,
      headers: event.headers,
    },
    event,
    context,
  );
```

[See full AWS SAM example](https://github.com/openapistack/openapi-backend/tree/examples/aws-sam)

[See full AWS CDK example](https://github.com/openapistack/openapi-backend/tree/examples/aws-cdk)

[See full SST example](https://github.com/openapistack/openapi-backend/tree/examples/aws-sst)

[See full Serverless Framework example](https://github.com/openapistack/openapi-backend/tree/examples/serverless-framework)

### Azure Function

```javascript
module.exports = (context, req) =>
  api.handleRequest(
    {
      method: req.method,
      path: req.params.path,
      query: req.query,
      body: req.body,
      headers: req.headers,
    },
    context,
    req,
  );
```

[See full Azure Function example](https://github.com/openapistack/openapi-backend/tree/examples/azure-function)

### Fastify

```ts
import fastify from 'fastify';

fastify.route({
  method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  url: '/*',
  handler: async (request, reply) =>
    api.handleRequest(
      {
        method: request.method,
        path: request.url,
        body: request.body,
        query: request.query,
        headers: request.headers,
      },
      request,
      reply,
    ),
});
fastify.listen();
```

[See full Fastify example](https://github.com/openapistack/openapi-backend/tree/examples/fastify)

### Hapi

```javascript
import Hapi from '@hapi/hapi';

const server = new Hapi.Server({ host: '0.0.0.0', port: 9000 });
server.route({
  method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  path: '/{path*}',
  handler: (req, h) =>
    api.handleRequest(
      {
        method: req.method,
        path: req.path,
        body: req.payload,
        query: req.query,
        headers: req.headers,
      },
      req,
      h,
    ),
});
server.start();
```

[See full Hapi example](https://github.com/openapistack/openapi-backend/tree/examples/hapi-typescript)


### Koa

```javascript
import Koa from 'koa';
import bodyparser from 'koa-bodyparser';

const app = new Koa();

app.use(bodyparser());
app.use((ctx) =>
  api.handleRequest(
    ctx.request,
    ctx,
  ),
);
app.listen(9000);
```

[See full Koa example](https://github.com/openapistack/openapi-backend/tree/examples/koa)

## Registering Handlers for Operations

Handlers are registered for [`operationIds`](https://github.com/OAI/OpenAPI-Specification/blob/main/versions/3.0.2.md#fixed-fields-8)
found in the OpenAPI definitions. You can register handlers as shown above with [`new OpenAPIBackend()`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#parameter-optshandlers)
constructor opts, or using the [`register()`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#registeroperationid-handler)
method.

```javascript
async function getPetByIdHandler(c, req, res) {
  const id = c.request.params.id;
  const pet = await pets.getPetById(id);
  return res.status(200).json({ result: pet });
}
api.register('getPetById', getPetByIdHandler);
// or
api.register({
  getPetById: getPetByIdHandler,
});
```

Operation handlers are passed a special [Context object](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#context-object)
as the first argument, which contains the parsed request, the
matched API operation and input validation results. The other arguments in the example above are Express-specific
handler arguments.

## Request validation

The easiest way to enable request validation in your API is to register a [`validationFail`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#validationfail-handler)
handler.

```javascript
function validationFailHandler(c, req, res) {
  return res.status(400).json({ status: 400, err: c.validation.errors });
}
api.register('validationFail', validationFailHandler);
```

Once registered, this handler gets called if any JSON Schemas in either operation parameters (in: path, query, header,
cookie) or requestPayload don't match the request.

The context object `c` gets a `validation` property with the [validation result](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#validationresult-object).

### Controlling when requests get validated

Request validation is enabled by default. Pass `validate: false` to turn it off entirely, which also skips building the
Ajv validators at startup.

```javascript
const api = new OpenAPIBackend({ definition: './petstore.yml', validate: false });
```

You can also pass a predicate to decide per request. It receives the context object followed by the same handler
arguments you pass to `handleRequest`, and validation runs only when it returns `true`.

```javascript
const api = new OpenAPIBackend({
  definition: './petstore.yml',
  // skip validation for internal traffic, validate everything else
  validate: (c, req, res) => !req.headers['x-internal-request'],
});

api.handleRequest(req, req, res);
```

Note that type coercion happens as part of validation, so when `coerceTypes` is enabled, requests your predicate skips
won't have their path and query parameters coerced either.

## Response validation

OpenAPIBackend doesn't automatically perform response validation for your handlers, but you can register a
[`postResponseHandler`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#postresponsehandler-handler)
to add a response validation step using [`validateResponse`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#validateresponseres-operation).

```javascript
api.register({
  getPets: (c) => {
    // when a postResponseHandler is registered, your operation handlers' return value gets passed to context.response
    return [{ id: 1, name: 'Garfield' }];
  },
  postResponseHandler: (c, req, res) => {
    const valid = c.api.validateResponse(c.response, c.operation);
    if (valid.errors) {
      // response validation failed
      return res.status(502).json({ status: 502, err: valid.errors });
    }
    return res.status(200).json(c.response);
  },
});
```

It's also possible to validate the response headers using [`validateResponseHeaders`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#validateresponseheadersheaders-operation-opts).

```javascript
api.register({
  getPets: (c) => {
    // when a postResponseHandler is registered, your operation handlers' return value gets passed to context.response
    return [{ id: 1, name: 'Garfield' }];
  },
  postResponseHandler: (c, req, res) => {
    const valid = c.api.validateResponseHeaders(res.headers, c.operation, {
      statusCode: res.statusCode,
      setMatchType: 'exact',
    });
    if (valid.errors) {
      // response validation failed
      return res.status(502).json({ status: 502, err: valid.errors });
    }
    return res.status(200).json(c.response);
  },
});
```

## Auth / Security Handlers

If your OpenAPI definition contains [Security Schemes](https://github.com/OAI/OpenAPI-Specification/blob/master/versions/3.0.0.md#securitySchemeObject)
you can register security handlers to handle authorization for your API:

```yaml
components:
  securitySchemes:
  - ApiKey:
      type: apiKey
      in: header
      name: x-api-key
security:
  - ApiKey: []
```

```javascript
api.registerSecurityHandler('ApiKey', (c) => {
  const authorized = c.request.headers['x-api-key'] === 'SuperSecretPassword123';
  // truthy return values are interpreted as auth success
  // you can also add any auth information to the return value
  return authorized;
});
```

The authorization status and return values of each security handler can be
accessed via the [Context Object](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#context-object)

You can also register an [`unauthorizedHandler`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#unauthorizedhandler-handler)
to handle unauthorized requests.

```javascript
api.register('unauthorizedHandler', (c, req, res) => {
  return res.status(401).json({ err: 'unauthorized' })
});
```

**Important:** security handlers compute the authorization result and expose it as `context.security.authorized`. They
don't stop request handling on their own. To reject unauthorized requests, register an `unauthorizedHandler` or set
`strict: true`, which makes `handleRequest` reject with a `401-unauthorized` error instead. Without either, the matched
operation handler still runs (you get warned once) and is responsible for checking `context.security.authorized`. The
same applies to request validation and the `validationFail` handler. See [SECURITY.md](SECURITY.md) for the full contract.
To catch handlers that skip these checks, see [Static analysis with CodeQL](#static-analysis-with-codeql).

See examples:
- [API Key auth (express)](https://github.com/openapistack/openapi-backend/tree/examples/express-apikey-auth)
- [JWT auth (express)](https://github.com/openapistack/openapi-backend/tree/examples/express-jwt-auth)

## Mocking API responses

Mocking APIs just got really easy with OpenAPI Backend! Register a [`notImplemented`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md#notimplemented-handler)
handler and use [`mockResponseForOperation()`](https://github.com/openapistack/openapi-backend/blob/main/DOCS.md##mockresponseforoperationoperationid-opts)
to generate mock responses for operations with no custom handlers specified yet:

```javascript
api.register('notImplemented', (c, req, res) => {
  const { status, mock } = c.api.mockResponseForOperation(c.operation.operationId);
  return res.status(status).json(mock);
});
```

OpenAPI Backend supports mocking responses using both OpenAPI example objects and JSON Schema:
```yaml
paths:
  '/pets':
    get:
      operationId: getPets
      summary: List pets
      responses:
        200:
          $ref: '#/components/responses/PetListWithExample'
  '/pets/{id}':
    get:
      operationId: getPetById
      summary: Get pet by its id
      responses:
        200:
          $ref: '#/components/responses/PetResponseWithSchema'
components:
  responses:
    PetListWithExample:
      description: List of pets
      content:
        'application/json':
          example:
            - id: 1
              name: Garfield
            - id: 2
              name: Odie
    PetResponseWithSchema:
      description: A single pet
      content:
        'application/json':
          schema:
            type: object
            properties:
              id:
                type: integer
                minimum: 1
              name:
                type: string
                example: Garfield
```

The example above will yield:
```javascript
api.mockResponseForOperation('getPets'); // => { status: 200, mock: [{ id: 1, name: 'Garfield' }, { id: 2, name: 'Odie' }]}
api.mockResponseForOperation('getPetById'); // => { status: 200, mock: { id: 1, name: 'Garfield' }}
```

[See full Mock API example on Express](https://github.com/openapistack/openapi-backend/tree/examples/express-ts-mock)

## Testing

`createTestClient()` from `openapi-backend/testing` gives you a test client with a method for every operation in your
API definition. Requests go into your app in the same process as your tests, and every response is checked against
the definition.

```typescript
import { createTestClient } from 'openapi-backend/testing';
import { api, app } from '../src/app';

const client = createTestClient(api, { app });

test('getPetById returns the pet', async () => {
  const res = await client.getPetById({ params: { id: 1 } });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ id: 1, name: 'Garfield', type: 'cat' });
});
```

See [Testing](https://openapistack.co/docs/openapi-backend/testing) in the documentation.

## MCP

`createMcpServer()` from `openapi-backend/mcp` makes your API usable by AI agents over the
[Model Context Protocol](https://modelcontextprotocol.io). It takes the same `app` you pass to `createTestClient()`,
except a URL: tool calls stay in your process.

```typescript
import { createMcpServer } from 'openapi-backend/mcp';

const mcp = createMcpServer(api, { app });

app.use('/mcp', mcp.node);
```

Agents get three tools, however large the API is:

- `search_operations` finds operations by keyword, tag or access
- `describe_operation` returns the contract of one operation: parameters, body schema, responses
- `call_read_operation` calls an operation

Calls are sent into your app as HTTP requests in the same process, so they pass the same middleware, security
handlers, validation and operation handlers as any other request. The credentials of the MCP request are forwarded
with each call. The model never sees them and can't set them.

**Only read operations are exposed by default.** Writes get a tool of their own, so MCP clients can ask for approval
on writes and let reads through:

```typescript
const mcp = createMcpServer(api, { app, access: 'read-write' }); // adds call_write_operation
```

GET, HEAD and OPTIONS operations are reads, everything else is a write. Use the `x-mcp` extension on an operation,
a path item or the document root to say otherwise:

```yaml
paths:
  /pets/search:
    post:
      operationId: searchPets
      x-mcp:
        access: read # read | write | none
```

`access: none` hides an operation from agents. So does what other tools read from the same key as off:
`x-mcp: false`, `enabled: false`, `hide: true` and `skip: true`.

Mount it the way your framework handles requests:

| You have | Mount it with |
| --- | --- |
| Express, Connect, plain `http` | `app.use('/mcp', mcp.node)` |
| Hono, Bun, Deno, Workers | `app.all('/mcp', (c) => mcp.fetch(c.req.raw))` |
| AWS Lambda | `mcp.lambda(event)`, with `app: lambda(handler)` |
| Fastify, Koa, Hapi, anything else | `mcp.handleRequest({ method, headers, body })` returns `{ status, headers, body }` |

The server is stateless and implements MCP revision 2026-07-28 over Streamable HTTP. Clients that still start with
the `initialize` handshake work too. It adds no dependencies.

`openapi-backend/mcp` is experimental: its API can change in a minor release until 6.0. Read
[the MCP section of the threat model](docs/threat-model.md#16-what-about-the-mcp-adapter) before exposing it.

See [MCP](https://openapistack.co/docs/openapi-backend/mcp) in the documentation.

## Static analysis with CodeQL

[openapi-backend-codeql](https://github.com/openapistack/openapi-backend-codeql) provides CodeQL queries that find
insecure openapi-backend setups, like security requirements or request validation that never get enforced, or a
`validate` predicate the client can switch off.

It also includes models that let CodeQL's built-in queries (SQL injection, XSS, path traversal, ...) treat
`context.request` in your handlers as user input.

## Software Bill of Materials

A [CycloneDX](https://cyclonedx.org) SBOM for the published package is maintained in [`sbom/openapi-backend.cdx.json`](sbom/openapi-backend.cdx.json), alongside a [full-tree variant](sbom/openapi-backend.full.cdx.json) that includes devDependencies and CSV license listings. Third-party licenses and copyright holders are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Starting with the first release after 5.21.2, each [GitHub release](https://github.com/openapistack/openapi-backend/releases) has the SBOMs, license listings and notices generated at its tag attached as assets. Release notes are collected in [CHANGELOG.md](CHANGELOG.md).

To browse the SBOM interactively, open [CycloneDX Sunshine](https://cyclonedx.github.io/Sunshine/) and load the JSON file.

Regenerate after dependency changes with:

```
npm run sbom
```

## Commercial support

For assistance with integrating openapi-backend in your company, reach out at support@openapistack.co.

## Contributing

OpenAPI Backend is Free and Open Source Software. Issues and pull requests are more than welcome!

