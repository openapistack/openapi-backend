// library code, any is fine
/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * openapi-backend/mcp
 *
 * An MCP (Model Context Protocol) server for APIs built with openapi-backend. It gives an agent a fixed set of tools
 * to search the operations of your API definition, describe them and call them. Calls are sent into your app as
 * HTTP requests, in the same process, so they pass the same middleware, security handlers, validation and operation
 * handlers as any other request.
 *
 * Implements MCP revision 2026-07-28 over Streamable HTTP. Stateless: one POST in, one JSON response out.
 *
 * Experimental: the API of this module can change in a minor release until openapi-backend 6.0.
 *
 * See https://openapistack.co/docs/openapi-backend/mcp
 */

import type * as http from 'http';
import * as _ from 'lodash';
import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';
import type { OpenAPIBackend } from './backend';
import type { Operation } from './router';
import {
  App,
  OutgoingRequest,
  ReceivedResponse,
  RequestTarget,
  TransformResponse,
  baseMediaType,
  buildRequest,
  createTransport,
  distance,
  fillPathTemplate,
  initialize,
  isJsonMediaType,
  preferredMediaType,
  requestValidationIssue,
  routerRequest,
  serializeQuery,
} from './client';

export { lambda } from './client';
export type { LambdaAdapterOptions } from './client';

type ParameterObject = OpenAPIV3.ParameterObject | OpenAPIV3_1.ParameterObject;
type RequestBodyObject = OpenAPIV3.RequestBodyObject | OpenAPIV3_1.RequestBodyObject;
type ResponseObject = OpenAPIV3.ResponseObject | OpenAPIV3_1.ResponseObject;
type SecuritySchemeObject = OpenAPIV3.SecuritySchemeObject | OpenAPIV3_1.SecuritySchemeObject;
type JsonObject = { [key: string]: any };

/*
 * Types
 */

/**
 * How an operation is exposed through MCP: as a read, as a write, or not at all
 */
export type McpAccess = 'read' | 'write' | 'none';

/**
 * The `x-mcp` extension. Can be set on an operation, on a path item and on the root of the API definition.
 * The most specific one wins.
 *
 * Other tools read the same key. What switches an operation off for them hides it here too: `x-mcp: false`,
 * `enabled: false`, `hide: true` and `skip: true`.
 */
export interface McpOperationExtension {
  /** overrides the access class the HTTP method implies. 'none' hides the operation from MCP */
  access?: McpAccess;
  /** whether calling the operation again with the same arguments has no additional effect */
  idempotent?: boolean;
  /** whether the operation may overwrite or remove something, as opposed to only adding */
  destructive?: boolean;
}

/**
 * Options for the `oauth` option of createMcpServer()
 */
export interface McpOAuthOptions {
  /** the canonical URL of the MCP endpoint, like https://api.example.com/mcp. Tokens are requested for this resource */
  resource: string;
  /** the issuer URLs of the authorization servers that issue tokens for this API */
  authorizationServers: string[];
  /** the scopes clients can request */
  scopesSupported?: string[];
}

/**
 * Options for createMcpServer()
 */
export interface McpServerOptions {
  /** the app that serves your API. Tool calls are sent into it as HTTP requests */
  app?: App;
  /** the path your app serves the API at (default: api.apiRoot) */
  basePath?: string;
  /** without an app: turns what api.handleRequest() returns into a response */
  transformResponse?: TransformResponse;
  /** whether write operations are exposed (default: 'read') */
  access?: 'read' | 'read-write';
  /** separate tools for calling reads and writes, instead of one call_operation tool (default: true) */
  split?: boolean;
  /** overrides how an operation is classified. Return undefined to use the x-mcp extension or the HTTP method */
  classify?: (operation: Operation) => McpAccess | undefined;
  /** the headers copied from the MCP request to the requests sent to your app (default: derived from securitySchemes) */
  forwardHeaders?: string[];
  /** serves OAuth protected resource metadata, and answers 401 with a WWW-Authenticate challenge */
  oauth?: McpOAuthOptions;
  /** the browser origins allowed to call the endpoint. '*' allows any (default: none) */
  allowedOrigins?: string[];
  /** the instructions sent to MCP clients (default: generated from the API definition) */
  instructions?: string;
  /** the largest response body passed to the model untruncated, in bytes (default: 262144) */
  maxResponseBytes?: number;
  /**
   * how long a tool call waits for the API to answer, in milliseconds (default: 30000). After that the call is
   * reported as failed. The operation itself may still complete
   */
  timeout?: number;
  /** answer the `initialize` handshake of clients older than MCP 2026-07-28 (default: true) */
  legacy?: boolean;
}

/**
 * A request to the MCP endpoint
 */
export interface McpRequest {
  /** the HTTP method */
  method: string;
  /** the request headers */
  headers: { [name: string]: string | string[] | undefined };
  /** the request body: a parsed JSON value, a string or a Buffer */
  body?: unknown;
  /** the request path. Only needed to serve the OAuth protected resource metadata */
  path?: string;
  /** aborted when the client is gone, so a running tool call can be stopped */
  signal?: AbortSignal;
}

/**
 * The response to write for a request to the MCP endpoint
 */
export interface McpResponse {
  status: number;
  headers: { [name: string]: string };
  /** a JSON value. Undefined when the response has no body */
  body?: unknown;
}

/**
 * An MCP server for an OpenAPIBackend instance. Opens no sockets: mount one of its methods in your app.
 */
export interface McpServer {
  /** handles a request to the MCP endpoint. Never rejects */
  handleRequest(request: McpRequest): Promise<McpResponse>;
  /** a Node.js request listener, also usable as Express or Connect middleware */
  node(req: http.IncomingMessage, res: http.ServerResponse): Promise<void>;
  /** a fetch handler, for Hono, Bun, Deno and Workers */
  fetch(request: Request): Promise<Response>;
  /** handles an API Gateway (REST or HTTP API) or function URL event */
  lambda(event: any): Promise<{ statusCode: number; headers: { [name: string]: string }; body: string }>;
  /** the OAuth protected resource metadata (RFC 9728), when the `oauth` option is set */
  readonly protectedResourceMetadata: JsonObject | undefined;
  /** the path to serve the OAuth protected resource metadata at, when the `oauth` option is set */
  readonly protectedResourceMetadataPath: string | undefined;
  /** the OpenAPIBackend instance */
  readonly api: OpenAPIBackend<any>;
}

/*
 * Protocol constants
 */

/** the MCP revision this server implements */
export const MCP_PROTOCOL_VERSION = '2026-07-28';

// revisions with an initialize handshake, answered when the `legacy` option is on
// 2025-03-26 is left out: it allows JSON-RPC batches, which this server doesn't take
const LEGACY_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'];

const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

const ERROR_PARSE = -32700;
const ERROR_INVALID_REQUEST = -32600;
const ERROR_METHOD_NOT_FOUND = -32601;
const ERROR_INVALID_PARAMS = -32602;
const ERROR_INTERNAL = -32603;
const ERROR_HEADER_MISMATCH = -32020;
const ERROR_UNSUPPORTED_PROTOCOL_VERSION = -32022;

const LIST_TTL_MS = 3600000;
const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_RESPONSE_BYTES = 262144;
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 50;
// bounds on what a client can make the server compare
const MAX_QUERY_TOKENS = 16;
const MAX_SUGGESTION_LENGTH = 128;

const TOOL_SEARCH = 'search_operations';
const TOOL_DESCRIBE = 'describe_operation';
const TOOL_CALL_READ = 'call_read_operation';
const TOOL_CALL_WRITE = 'call_write_operation';
const TOOL_CALL = 'call_operation';

// headers a tool call can never set, whatever the API definition declares
// set on every request a tool call sends, so that a tool call can never reach an MCP endpoint
const CALL_HEADER = 'x-openapi-backend-mcp-call';

const RESERVED_REQUEST_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'host',
  'content-length',
  'content-type',
  'accept',
  'connection',
  'transfer-encoding',
  'upgrade',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  CALL_HEADER,
]);

// response headers that are useful to a model. Headers documented for the response in the definition are added
const RESPONSE_HEADERS = new Set(['content-type', 'location', 'etag', 'last-modified', 'retry-after', 'link']);

// response headers that never reach the model
const HIDDEN_RESPONSE_HEADERS = new Set([
  'set-cookie',
  'set-cookie2',
  'www-authenticate',
  'proxy-authenticate',
  'authorization',
  'proxy-authorization',
  'cookie',
]);

// path segments URL parsers resolve instead of passing on: ".", ".." and their percent-encoded forms
const DOT_SEGMENT = /^(\.|%2e){1,2}$/i;

// query string parsers stop reading after this many parameters
const MAX_QUERY_PAIRS = 1000;

const FORM_MEDIA_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data']);

const METHOD_DEFAULTS: { [method: string]: { access: McpAccess; idempotent: boolean; destructive: boolean } } = {
  get: { access: 'read', idempotent: true, destructive: false },
  head: { access: 'read', idempotent: true, destructive: false },
  options: { access: 'read', idempotent: true, destructive: false },
  query: { access: 'read', idempotent: true, destructive: false },
  post: { access: 'write', idempotent: false, destructive: false },
  put: { access: 'write', idempotent: true, destructive: true },
  patch: { access: 'write', idempotent: false, destructive: true },
  delete: { access: 'write', idempotent: true, destructive: true },
  trace: { access: 'none', idempotent: true, destructive: false },
};

/*
 * createMcpServer()
 */

/**
 * Creates an MCP server for an OpenAPIBackend instance
 *
 * @param api - the OpenAPIBackend instance
 * @param options - the app that serves your API, and what to expose
 * @returns an MCP server to mount in your app
 */
export function createMcpServer(api: OpenAPIBackend<any>, options: McpServerOptions = {}): McpServer {
  const access = options.access ?? 'read';
  if (access !== 'read' && access !== 'read-write') {
    throw new TypeError(`createMcpServer(): \`access\` must be 'read' or 'read-write', got ${JSON.stringify(access)}`);
  }
  if (typeof options.app === 'string' || options.app instanceof URL) {
    // an MCP server in front of another server forwards credentials to it, and follows where it redirects
    throw new TypeError(
      'createMcpServer(): `app` must be the app that serves your API in this process, not a URL. ' +
        'See https://openapistack.co/docs/openapi-backend/mcp/frameworks',
    );
  }
  const state: ServerState = {
    api,
    options,
    access,
    split: options.split ?? true,
    legacy: options.legacy ?? true,
    maxResponseBytes: options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
    timeout: options.timeout ?? DEFAULT_TIMEOUT_MS,
    misclassified: new Set(),
    allowedOrigins: new Set((options.allowedOrigins || []).map((origin) => origin.toLowerCase())),
    target: { api, basePath: options.basePath },
    send: createTransport(api, options.app, options.transformResponse, {
      name: 'createMcpServer()',
      docs: 'https://openapistack.co/docs/openapi-backend/mcp/frameworks',
      maxResponseBytes: options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
    }).send,
    oauth: options.oauth ? oauthState(options.oauth) : undefined,
    bodyValidators: new WeakMap(),
  };

  const handleRequest = async (request: McpRequest): Promise<McpResponse> => {
    try {
      return await handleHttp(state, request);
    } catch {
      // never reject, and never leak what went wrong
      return rpcError(500, null, ERROR_INTERNAL, 'Internal error');
    }
  };

  return {
    api,
    handleRequest,
    node: (req, res) => handleNode(handleRequest, req, res),
    fetch: (request) => handleFetch(handleRequest, request),
    lambda: (event) => handleLambda(handleRequest, event),
    protectedResourceMetadata: state.oauth?.metadata,
    protectedResourceMetadataPath: state.oauth?.metadataPath,
  };
}

interface OAuthState {
  metadata: JsonObject;
  metadataPath: string;
  challenge: string;
}

interface ServerState {
  api: OpenAPIBackend<any>;
  options: McpServerOptions;
  access: 'read' | 'read-write';
  split: boolean;
  legacy: boolean;
  maxResponseBytes: number;
  timeout: number;
  /** operations classify() gave no usable answer for. They are hidden, and reported once */
  misclassified: Set<string>;
  allowedOrigins: Set<string>;
  target: RequestTarget;
  send: (request: OutgoingRequest) => Promise<ReceivedResponse>;
  oauth?: OAuthState;
  catalog?: Catalog;
  /** validators for bodies the validator of the API doesn't check, by operation */
  bodyValidators: WeakMap<object, BodyValidator[]>;
}

type BodyValidator = ((data: unknown) => unknown) & { errors?: any[] | null };

/**
 * The id to answer with: only strings and numbers are echoed
 */
function rpcId(id: unknown): string | number | null {
  return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id)) ? id : null;
}

function oauthState(oauth: McpOAuthOptions): OAuthState {
  let resource: URL;
  try {
    resource = new URL(oauth.resource);
  } catch {
    throw new TypeError(
      'createMcpServer(): `oauth.resource` must be the URL of the MCP endpoint, like https://api.example.com/mcp',
    );
  }
  if (!Array.isArray(oauth.authorizationServers) || oauth.authorizationServers.length === 0) {
    throw new TypeError('createMcpServer(): `oauth.authorizationServers` must list at least one issuer URL');
  }
  // RFC 9728: the well-known path goes between the host and the path of the resource
  const metadataPath = `/.well-known/oauth-protected-resource${resource.pathname.replace(/\/+$/, '')}`;
  const metadataUrl = `${resource.origin}${metadataPath}`;
  const scopes = oauth.scopesSupported?.length ? oauth.scopesSupported : undefined;
  const quote = (value: string) => value.replace(/[\\"]/g, '\\$&');
  return {
    metadataPath,
    metadata: {
      resource: oauth.resource,
      authorization_servers: [...oauth.authorizationServers],
      ...(scopes ? { scopes_supported: [...scopes] } : {}),
      bearer_methods_supported: ['header'],
    },
    challenge:
      `Bearer resource_metadata="${quote(metadataUrl)}"` + (scopes ? `, scope="${quote(scopes.join(' '))}"` : ''),
  };
}

/*
 * HTTP
 */

function header(request: McpRequest, name: string): string | undefined {
  const headers = request.headers || {};
  const key = name in headers ? name : Object.keys(headers).find((candidate) => candidate.toLowerCase() === name);
  const value = key === undefined ? undefined : headers[key];
  return Array.isArray(value) ? value[0] : value;
}

function json(status: number, body: unknown, headers: { [name: string]: string } = {}): McpResponse {
  return { status, headers: { 'content-type': 'application/json', ...headers }, body };
}

function rpcError(
  status: number,
  id: unknown,
  code: number,
  message: string,
  data?: unknown,
  headers?: { [name: string]: string },
): McpResponse {
  const error = data === undefined ? { code, message } : { code, message, data };
  return json(status, { jsonrpc: '2.0', id: id ?? null, error }, headers);
}

/**
 * Thrown to answer the MCP request with 401, so the client starts its sign-in flow
 */
class Unauthorized extends Error {}

function unauthorized(state: ServerState, id: unknown): McpResponse {
  return rpcError(401, id, ERROR_INVALID_REQUEST, 'Unauthorized', undefined, {
    'www-authenticate': (state.oauth as OAuthState).challenge,
  });
}

async function handleHttp(state: ServerState, request: McpRequest): Promise<McpResponse> {
  if (header(request, CALL_HEADER) !== undefined) {
    // a tool call that was routed to an MCP endpoint, for example by a path parameter named like its mount path
    return rpcError(403, null, ERROR_INVALID_REQUEST, 'Forbidden: tool calls can not reach the MCP endpoint');
  }
  // browsers send Origin. Checking it protects local servers against DNS rebinding
  const origin = header(request, 'origin');
  if (origin !== undefined && !state.allowedOrigins.has('*') && !state.allowedOrigins.has(origin.toLowerCase())) {
    return rpcError(403, null, ERROR_INVALID_REQUEST, 'Origin not allowed');
  }

  const method = String(request.method || '').toUpperCase();
  if (state.oauth && method === 'GET' && request.path?.split('?')[0] === state.oauth.metadataPath) {
    return json(200, state.oauth.metadata);
  }
  if (method !== 'POST') {
    return rpcError(
      405,
      null,
      ERROR_INVALID_REQUEST,
      'Method not allowed. The MCP endpoint only accepts POST',
      undefined,
      {
        allow: 'POST',
      },
    );
  }

  let message: any = request.body;
  if (typeof message === 'string' || Buffer.isBuffer(message)) {
    try {
      message = JSON.parse(message.toString());
    } catch {
      return rpcError(400, null, ERROR_PARSE, 'Parse error: the request body is not valid JSON');
    }
  }
  if (!_.isPlainObject(message) || message.jsonrpc !== '2.0') {
    return rpcError(400, null, ERROR_INVALID_REQUEST, 'Invalid request: expected a single JSON-RPC 2.0 message');
  }
  if (typeof message.method !== 'string') {
    if ('result' in message || 'error' in message) {
      // a response from the client. This server never sends requests, so there is nothing to match it to
      return { status: 202, headers: {} };
    }
    return rpcError(400, rpcId(message.id), ERROR_INVALID_REQUEST, 'Invalid request: no method');
  }
  const isNotification = !('id' in message);
  const id = isNotification ? null : rpcId(message.id);
  if (!isNotification && id === null) {
    return rpcError(400, null, ERROR_INVALID_REQUEST, 'Invalid request: the id must be a string or a number');
  }
  const params = message.params === undefined ? {} : message.params;
  if (!_.isPlainObject(params)) {
    return rpcError(400, id, ERROR_INVALID_PARAMS, 'Invalid params: expected an object');
  }

  if (state.oauth && !header(request, 'authorization')) {
    return unauthorized(state, id);
  }

  if (isNotification) {
    // nothing to answer. This revision defines no header requirements for notifications
    return { status: 202, headers: {} };
  }
  const era = protocolEra(state, request, message.method, params, id);
  if ('response' in era) {
    return era.response;
  }

  await initialize(state.api);
  const catalog = getCatalog(state);
  const serverInfo = {
    name: catalog.info.title,
    title: catalog.info.title,
    version: catalog.info.version,
  };
  const result = (value: JsonObject): McpResponse =>
    json(200, {
      jsonrpc: '2.0',
      id,
      result: era.modern
        ? { resultType: 'complete', ...value, _meta: { ...value._meta, [META_SERVER_INFO]: serverInfo } }
        : value,
    });
  const cacheable = era.modern ? { ttlMs: LIST_TTL_MS, cacheScope: 'public' } : {};
  const instructions = state.options.instructions ?? defaultInstructions(state, catalog);

  switch (message.method) {
    case 'server/discover':
      return result({
        supportedVersions: supportedVersions(state),
        capabilities: { tools: {} },
        instructions,
        ...cacheable,
      });
    case 'initialize':
      if (era.modern) {
        // 2026-07-28 has no handshake
        return rpcError(404, id, ERROR_METHOD_NOT_FOUND, `Method not found: ${message.method}`);
      }
      return result({
        protocolVersion: era.version,
        capabilities: { tools: {} },
        serverInfo,
        instructions,
      });
    case 'ping':
      return result({});
    case 'tools/list':
      return result({ tools: toolDefinitions(state, catalog), ...cacheable });
    case 'tools/call': {
      const tool = toolDefinitions(state, catalog).find((candidate) => candidate.name === params.name);
      if (!tool) {
        return rpcError(200, id, ERROR_INVALID_PARAMS, `Unknown tool: ${String(params.name)}`);
      }
      const args = params.arguments === undefined ? {} : params.arguments;
      try {
        return result(await callTool(state, catalog, tool.name, args, request));
      } catch (error) {
        if (error instanceof Unauthorized && state.oauth) {
          return unauthorized(state, id);
        }
        throw error;
      }
    }
    default:
      return rpcError(era.modern ? 404 : 200, id, ERROR_METHOD_NOT_FOUND, `Method not found: ${message.method}`);
  }
}

function supportedVersions(state: ServerState) {
  return state.legacy ? [MCP_PROTOCOL_VERSION, ...LEGACY_PROTOCOL_VERSIONS] : [MCP_PROTOCOL_VERSION];
}

/**
 * Mcp-Name values that aren't plain ASCII are sent as =?base64?...?=
 */
function decodeHeaderValue(value: string): string {
  const match = value.match(/^=\?base64\?(.*)\?=$/);
  return match ? Buffer.from(match[1], 'base64').toString() : value;
}

/**
 * Works out which protocol revision a request speaks, and checks the headers that have to agree with the body
 */
function protocolEra(
  state: ServerState,
  request: McpRequest,
  method: string,
  params: JsonObject,
  id: unknown,
): { modern: boolean; version: string } | { response: McpResponse } {
  const unsupported = (requested: unknown) => ({
    response: rpcError(400, id, ERROR_UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version', {
      supported: supportedVersions(state),
      requested: typeof requested === 'string' ? requested.slice(0, 64) : '',
    }),
  });
  const mismatch = (message: string) => ({
    response: rpcError(400, id, ERROR_HEADER_MISMATCH, `Header mismatch: ${message}`),
  });

  const headerVersion = header(request, 'mcp-protocol-version');
  const metaVersion = _.isPlainObject(params._meta) ? params._meta[META_PROTOCOL_VERSION] : undefined;

  if (method === 'initialize' && metaVersion === undefined && headerVersion !== MCP_PROTOCOL_VERSION) {
    // the handshake of revisions before 2026-07-28. Nothing is remembered: there is no session
    const requested = params.protocolVersion;
    if (!state.legacy) {
      return requested === MCP_PROTOCOL_VERSION
        ? { response: rpcError(404, id, ERROR_METHOD_NOT_FOUND, `Method not found: ${method}`) }
        : unsupported(requested);
    }
    return {
      modern: false,
      version: LEGACY_PROTOCOL_VERSIONS.includes(requested) ? requested : LEGACY_PROTOCOL_VERSIONS[0],
    };
  }

  if (metaVersion !== undefined) {
    // a stateless request: it carries its own version, and the headers have to agree with the body
    if (headerVersion === undefined) {
      return mismatch('the MCP-Protocol-Version header is required');
    }
    if (headerVersion !== metaVersion) {
      return mismatch('MCP-Protocol-Version does not match the request body');
    }
    if (metaVersion !== MCP_PROTOCOL_VERSION) {
      return unsupported(metaVersion);
    }
    const headerMethod = header(request, 'mcp-method');
    if (headerMethod === undefined) {
      return mismatch('the Mcp-Method header is required');
    }
    if (headerMethod !== method) {
      return mismatch('Mcp-Method does not match the request body');
    }
    if (method === 'tools/call') {
      const headerName = header(request, 'mcp-name');
      if (headerName === undefined) {
        return mismatch('the Mcp-Name header is required');
      }
      if (decodeHeaderValue(headerName) !== params.name) {
        return mismatch('Mcp-Name does not match the request body');
      }
    }
    return { modern: true, version: metaVersion };
  }
  if (headerVersion === MCP_PROTOCOL_VERSION) {
    return {
      response: rpcError(
        400,
        id,
        ERROR_INVALID_PARAMS,
        `Invalid params: _meta["${META_PROTOCOL_VERSION}"] is required`,
      ),
    };
  }
  if (!state.legacy) {
    return headerVersion === undefined
      ? mismatch('the MCP-Protocol-Version header is required')
      : unsupported(headerVersion);
  }
  if (headerVersion === undefined) {
    // the header came with 2025-06-18, and is not sent with the first request after initialize by every client
    return { modern: false, version: LEGACY_PROTOCOL_VERSIONS[LEGACY_PROTOCOL_VERSIONS.length - 1] };
  }
  return LEGACY_PROTOCOL_VERSIONS.includes(headerVersion)
    ? { modern: false, version: headerVersion }
    : unsupported(headerVersion);
}

/**
 * Reads the request body. Resolves with undefined when it is larger than the limit
 */
function readBody(req: http.IncomingMessage): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    if (req.readableEnded || req.destroyed) {
      // something else read the body and didn't leave it on the request
      resolve(Buffer.alloc(0));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_REQUEST_BYTES) {
        // stop keeping the body, but let the rest of it drain so the response can be written
        req.off('data', onData);
        req.resume();
        resolve(undefined);
        return;
      }
      chunks.push(buffer);
    };
    req.on('data', onData);
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('close', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleNode(
  handleRequest: McpServer['handleRequest'],
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  let response: McpResponse;
  try {
    const method = String(req.method || '').toUpperCase();
    // body parsers such as express.json() leave the parsed body on the request
    let body: unknown = (req as any).body;
    let tooLarge = false;
    if (body === undefined && method === 'POST') {
      body = await readBody(req);
      tooLarge = body === undefined;
    }
    response = tooLarge
      ? rpcError(413, null, ERROR_INVALID_REQUEST, 'Request body too large', undefined, { connection: 'close' })
      : await handleRequest({
          method,
          headers: req.headers,
          body,
          path: (req as any).originalUrl || req.url,
          signal: goneSignal(res),
        });
  } catch {
    response = rpcError(500, null, ERROR_INTERNAL, 'Internal error');
  }
  try {
    if (res.headersSent) {
      // something else answered already. There is nothing left to say
      res.destroy();
      return;
    }
    const body = serialize(response);
    res.writeHead(response.status, response.headers);
    res.end(body);
  } catch {
    res.destroy();
  }
}

/**
 * A signal that is aborted when the connection closes before the response was written
 */
function goneSignal(res: http.ServerResponse): AbortSignal | undefined {
  if (typeof res?.once !== 'function' || typeof AbortController === 'undefined') {
    return undefined;
  }
  const controller = new AbortController();
  res.once('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller.signal;
}

/**
 * The response body as JSON. A body that can't be serialised, like one nested too deep, becomes an internal error
 */
function serialize(response: McpResponse): string | undefined {
  if (response.body === undefined) {
    return undefined;
  }
  try {
    return JSON.stringify(response.body);
  } catch {
    const failed = rpcError(500, null, ERROR_INTERNAL, 'Internal error');
    response.status = failed.status;
    response.headers = failed.headers;
    return JSON.stringify(failed.body);
  }
}

async function handleFetch(handleRequest: McpServer['handleRequest'], request: Request): Promise<Response> {
  const headers: { [name: string]: string } = {};
  request.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value;
  });
  const method = request.method.toUpperCase();
  let path: string | undefined;
  try {
    path = new URL(request.url).pathname;
  } catch {
    path = undefined;
  }
  let response: McpResponse;
  try {
    response = await handleRequest({
      method,
      headers,
      body: method === 'POST' ? await request.text() : undefined,
      path,
      signal: request.signal,
    });
  } catch {
    // the body could not be read
    response = rpcError(400, null, ERROR_PARSE, 'Parse error');
  }
  const body = serialize(response);
  return new Response(body === undefined ? null : body, {
    status: response.status,
    headers: response.headers,
  });
}

async function handleLambda(handleRequest: McpServer['handleRequest'], event: any) {
  const body =
    typeof event?.body === 'string' && event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString()
      : (event?.body ?? undefined);
  const headers: McpRequest['headers'] = { ...(event?.headers || {}) };
  if (Array.isArray(event?.cookies) && event.cookies.length) {
    // payload format 2.0 moves the Cookie header to event.cookies
    headers['cookie'] = event.cookies.join('; ');
  }
  const response = await handleRequest({
    method: event?.httpMethod || event?.requestContext?.http?.method || '',
    headers,
    body,
    path: event?.rawPath || event?.path,
  });
  const serialized = serialize(response);
  return {
    statusCode: response.status,
    headers: response.headers,
    body: serialized === undefined ? '' : serialized,
  };
}

/*
 * The catalog: what the API definition says about each exposed operation
 */

interface CatalogEntry {
  operation: Operation;
  operationId: string;
  access: 'read' | 'write';
  idempotent: boolean;
  destructive: boolean;
  /** search tokens by field */
  tokens: { operationId: string[]; summary: string[]; tags: string[]; path: string[]; description: string[] };
}

interface Catalog {
  definition: unknown;
  info: { title: string; version: string; description?: string };
  /** exposed operations, in the order of the definition */
  entries: CatalogEntry[];
  byId: Map<string, CatalogEntry>;
  /** operationIds of operations that exist, but are writes on a server that only exposes reads */
  hiddenWrites: Set<string>;
  /** the lowercase names of the headers that carry credentials */
  credentialHeaders: Set<string>;
}

function getCatalog(state: ServerState): Catalog {
  const { api } = state;
  if (state.catalog && state.catalog.definition === api.definition) {
    return state.catalog;
  }
  const definition = (api.definition || {}) as JsonObject;
  const entries: CatalogEntry[] = [];
  const byId = new Map<string, CatalogEntry>();
  const hiddenWrites = new Set<string>();

  for (const operation of api.getOperations() as Operation[]) {
    const operationId = operation.operationId;
    // handlers are registered by operationId, so an operation without one can't be served
    if (!operationId || byId.has(operationId) || hiddenWrites.has(operationId)) {
      continue;
    }
    const classified = classifyOperation(state, definition, operation);
    if (classified.access === 'none') {
      continue;
    }
    if (classified.access === 'write' && state.access === 'read') {
      hiddenWrites.add(operationId);
      continue;
    }
    const entry: CatalogEntry = {
      operation,
      operationId,
      access: classified.access,
      idempotent: classified.idempotent,
      destructive: classified.destructive,
      tokens: {
        operationId: tokenize(operationId),
        summary: tokenize(operation.summary),
        tags: tokenize((operation.tags || []).join(' ')),
        path: tokenize(operation.path),
        description: tokenize(operation.description),
      },
    };
    entries.push(entry);
    byId.set(operationId, entry);
  }

  state.catalog = {
    definition: api.definition,
    info: {
      title: String(definition.info?.title || 'API'),
      version: String(definition.info?.version || '0.0.0'),
      description: typeof definition.info?.description === 'string' ? definition.info.description : undefined,
    },
    entries,
    byId,
    hiddenWrites,
    credentialHeaders: credentialHeaders(state, definition),
  };
  return state.catalog;
}

function extension(value: unknown): McpOperationExtension {
  return _.isPlainObject(value) ? (value as McpOperationExtension) : {};
}

/*
 * Other tools read the x-mcp key too, and have their own ways to say that an operation is not for MCP.
 * An operation that is off for one of them is off here.
 */

/**
 * Whether an x-mcp value hides what it is set on for good: `hide` (Redocly, also as `apiCalls.hide` and the older
 * `docs.hide`) and `skip` (oapi-codegen-dd). Nothing more specific brings the operation back
 */
function hides(value: unknown): boolean {
  if (!_.isPlainObject(value)) {
    return false;
  }
  const ext = value as JsonObject;
  return ext.hide === true || ext.skip === true || ext.apiCalls?.hide === true || ext.docs?.hide === true;
}

const OFF_WORDS = ['false', '0', 'no', 'off'];
const ON_WORDS = ['true', '1', 'yes', 'on'];

/**
 * What an x-mcp value says as an on/off switch, if anything: a boolean, or a word for one (openapi-mcp-generator,
 * mcp-from-openapi), or `enabled` (mcp-from-openapi). The most specific switch decides
 */
function toggle(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const word = value.trim().toLowerCase();
    return OFF_WORDS.includes(word) ? false : ON_WORDS.includes(word) ? true : undefined;
  }
  const enabled = _.isPlainObject(value) ? (value as JsonObject).enabled : undefined;
  return typeof enabled === 'boolean' ? enabled : undefined;
}

function classifyOperation(state: ServerState, definition: JsonObject, operation: Operation) {
  const defaults = METHOD_DEFAULTS[operation.method.toLowerCase()] || METHOD_DEFAULTS.post;
  // quick mode replaces a path item that is a $ref with its target, and drops what was written next to the $ref
  const input = state.api.inputDocument as JsonObject;
  const written = typeof input === 'object' ? input?.paths?.[operation.path] : undefined;
  // from the most specific place to the least specific one
  const values = [
    (operation as JsonObject)['x-mcp'],
    _.isPlainObject(written) && typeof written.$ref === 'string' ? written['x-mcp'] : undefined,
    definition.paths?.[operation.path]?.['x-mcp'],
    definition['x-mcp'],
    // where Redocly hides a whole API
    definition.info?.['x-mcp'],
  ];
  const switchedOff = values.some(hides) || values.map(toggle).find((value) => value !== undefined) === false;
  // the most specific x-mcp extension wins, field by field
  const extensions = values.map(extension);
  const pick = <K extends keyof McpOperationExtension>(key: K, valid: (value: unknown) => boolean) =>
    extensions.map((ext) => ext[key]).find(valid) as McpOperationExtension[K] | undefined;
  const isAccess = (value: unknown) => value === 'read' || value === 'write' || value === 'none';

  let override: unknown = state.options.classify?.(operation);
  if (override !== undefined && !isAccess(override)) {
    // not an answer, such as the promise of an async function. Hidden, rather than exposed by its HTTP method
    const name = operation.operationId || `${operation.method} ${operation.path}`;
    if (!state.misclassified.has(name)) {
      state.misclassified.add(name);
      console.warn(
        `createMcpServer(): classify() must return 'read', 'write', 'none' or undefined. ` +
          `It returned something else for ${name}, which is hidden from MCP clients.`,
      );
    }
    override = 'none';
  }
  const access =
    (override as McpAccess | undefined) ?? (switchedOff ? 'none' : (pick('access', isAccess) ?? defaults.access));
  const read = access === 'read';
  return {
    access: access as McpAccess,
    idempotent:
      pick('idempotent', _.isBoolean) ?? (read ? true : defaults.access === 'read' ? false : defaults.idempotent),
    destructive: read ? false : (pick('destructive', _.isBoolean) ?? defaults.destructive),
  };
}

/**
 * The definition says where credentials live. Those headers are copied from the MCP request to tool calls.
 */
function credentialHeaders(state: ServerState, definition: JsonObject): Set<string> {
  if (state.options.forwardHeaders) {
    return new Set(state.options.forwardHeaders.map((name) => name.toLowerCase()));
  }
  const headers = new Set<string>();
  const schemes = (definition.components?.securitySchemes || {}) as { [name: string]: SecuritySchemeObject };
  for (const scheme of Object.values(schemes)) {
    if (!scheme || typeof scheme !== 'object') {
      continue;
    }
    if (scheme.type === 'http' || scheme.type === 'oauth2' || scheme.type === 'openIdConnect') {
      headers.add('authorization');
    } else if (scheme.type === 'apiKey' && scheme.in === 'header' && scheme.name) {
      headers.add(scheme.name.toLowerCase());
    } else if (scheme.type === 'apiKey' && scheme.in === 'cookie') {
      headers.add('cookie');
    }
  }
  return headers;
}

/*
 * Search
 */

/**
 * Splits text into lowercase words. getPetById and /pets/{id} both contain "pet" and "id"
 */
function tokenize(text: unknown): string[] {
  if (typeof text !== 'string') {
    return [];
  }
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const FIELD_WEIGHTS: [keyof CatalogEntry['tokens'], number][] = [
  ['operationId', 4],
  ['summary', 3],
  ['tags', 3],
  ['path', 2],
  ['description', 1],
];

function tokenMatch(query: string, token: string): number {
  if (query === token) {
    return 1;
  }
  // "pet" finds "pets", and "pets" finds "pet"
  if (query.length >= 3 && token.length >= 3 && (token.startsWith(query) || query.startsWith(token))) {
    return 0.5;
  }
  return 0;
}

function score(entry: CatalogEntry, queryTokens: string[]): number {
  let total = 0;
  for (const query of queryTokens) {
    let best = 0;
    for (const [field, weight] of FIELD_WEIGHTS) {
      for (const token of entry.tokens[field]) {
        best = Math.max(best, weight * tokenMatch(query, token));
      }
    }
    total += best;
  }
  return total;
}

function summarize(entry: CatalogEntry) {
  const { operation } = entry;
  return {
    operationId: entry.operationId,
    method: operation.method.toUpperCase(),
    path: operation.path,
    ...(operation.summary ? { summary: operation.summary } : {}),
    access: entry.access,
    ...(operation.tags?.length ? { tags: operation.tags } : {}),
    ...(operation.deprecated ? { deprecated: true } : {}),
  };
}

function searchOperations(catalog: Catalog, args: JsonObject): ToolResult {
  for (const key of ['query', 'tag', 'access', 'cursor']) {
    if (args[key] !== undefined && typeof args[key] !== 'string') {
      return toolError(`"${key}" must be a string.`);
    }
  }
  if (args.access !== undefined && args.access !== 'read' && args.access !== 'write') {
    return toolError('"access" must be "read" or "write".');
  }
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 1)) {
    return toolError('"limit" must be a positive integer.');
  }
  const limit = Math.min(args.limit ?? DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);
  let offset = 0;
  if (args.cursor !== undefined) {
    offset = Number(Buffer.from(args.cursor, 'base64').toString());
    if (!Number.isInteger(offset) || offset < 0) {
      return toolError('Unknown "cursor". Pass the nextCursor of the previous result, with the same query.');
    }
  }

  const tag = args.tag?.toLowerCase();
  let matches = catalog.entries.filter(
    (entry) =>
      (!args.access || entry.access === args.access) &&
      (!tag || (entry.operation.tags || []).some((candidate) => candidate.toLowerCase() === tag)),
  );
  const queryTokens = tokenize(args.query?.slice(0, 1024)).slice(0, MAX_QUERY_TOKENS);
  if (queryTokens.length) {
    matches = matches
      .map((entry, index) => ({ entry, index, score: score(entry, queryTokens) }))
      .filter((match) => match.score > 0)
      .sort(
        (a, b) =>
          Number(Boolean(a.entry.operation.deprecated)) - Number(Boolean(b.entry.operation.deprecated)) ||
          b.score - a.score ||
          a.index - b.index,
      )
      .map((match) => match.entry);
  }

  const page = matches.slice(offset, offset + limit);
  const next = offset + limit;
  return toolSuccess({
    operations: page.map(summarize),
    total: matches.length,
    ...(next < matches.length ? { nextCursor: Buffer.from(String(next)).toString('base64') } : {}),
  });
}

/*
 * Describe
 */

/**
 * Turns the dereferenced schemas of the definition back into schemas with $refs to shared $defs, so that the
 * description of an operation stays small and recursive schemas stay finite
 */
class SchemaBundler {
  public defs: JsonObject = Object.create(null);
  private names = new Map<object, string>();
  private taken = new Set<string>();
  private stack = new Set<object>();
  private synthetic = 0;
  private openapi30: boolean;

  constructor(definition: JsonObject) {
    this.openapi30 = String(definition.openapi || '').startsWith('3.0');
    for (const [name, schema] of Object.entries(definition.components?.schemas || {})) {
      this.taken.add(name);
      if (schema && typeof schema === 'object' && !this.names.has(schema)) {
        this.names.set(schema, name);
      }
    }
  }

  public convert(node: unknown): any {
    if (Array.isArray(node)) {
      return node.map((item) => this.convert(item));
    }
    if (!node || typeof node !== 'object' || Buffer.isBuffer(node)) {
      return node;
    }
    if (!this.names.has(node) && this.stack.has(node)) {
      // a recursive schema that isn't a named component
      let name: string;
      do {
        this.synthetic += 1;
        name = `Schema${this.synthetic}`;
      } while (this.taken.has(name));
      this.taken.add(name);
      this.names.set(node, name);
    }
    const name = this.names.get(node);
    if (name !== undefined) {
      if (!(name in this.defs)) {
        this.defs[name] = {};
        // a definition is converted on its own: what led here is not part of it
        const outer = this.stack;
        this.stack = new Set();
        this.defs[name] = this.copy(node as JsonObject);
        this.stack = outer;
      }
      return { $ref: `#/$defs/${name.replace(/~/g, '~0').replace(/\//g, '~1')}` };
    }
    return this.copy(node as JsonObject);
  }

  private copy(node: JsonObject): JsonObject {
    this.stack.add(node);
    const copy: JsonObject = {};
    for (const [key, value] of Object.entries(node)) {
      copy[key] = this.convert(value);
    }
    this.stack.delete(node);
    if (this.openapi30 && copy.nullable === true && typeof copy.type === 'string') {
      // OpenAPI 3.0 schemas say nullable, JSON Schema says it with a type
      copy.type = [copy.type, 'null'];
      delete copy.nullable;
    }
    return copy;
  }
}

function parameterSchema(parameter: ParameterObject): JsonObject {
  const content = parameter.content ? Object.values(parameter.content)[0] : undefined;
  return ((parameter.schema || content?.schema || {}) as JsonObject) || {};
}

/**
 * The header parameters a tool call can set: the ones the operation declares, minus anything that carries credentials
 */
function settableHeaders(catalog: Catalog, operation: Operation): ParameterObject[] {
  return ((operation.parameters || []) as ParameterObject[]).filter((parameter) => {
    const name = String(parameter?.name || '').toLowerCase();
    return (
      parameter?.in === 'header' &&
      !RESERVED_REQUEST_HEADERS.has(name) &&
      !name.startsWith('x-forwarded-') &&
      !catalog.credentialHeaders.has(name)
    );
  });
}

function callToolFor(state: ServerState, entry: CatalogEntry) {
  if (!state.split) {
    return TOOL_CALL;
  }
  return entry.access === 'read' ? TOOL_CALL_READ : TOOL_CALL_WRITE;
}

function describeOperation(state: ServerState, catalog: Catalog, args: JsonObject): ToolResult {
  const found = findOperation(state, catalog, args.operationId);
  if ('error' in found) {
    return found.error;
  }
  const { entry } = found;
  const { operation } = entry;
  const bundler = new SchemaBundler((state.api.definition || {}) as JsonObject);
  const parameters = (operation.parameters || []) as ParameterObject[];

  const group = (items: ParameterObject[]) => {
    const properties: JsonObject = {};
    const required: string[] = [];
    for (const parameter of items) {
      const schema = bundler.convert(parameterSchema(parameter));
      properties[parameter.name] =
        parameter.description && !schema.description ? { description: parameter.description, ...schema } : schema;
      if (parameter.required || parameter.in === 'path') {
        required.push(parameter.name);
      }
    }
    return {
      schema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false },
      required: required.length > 0,
      empty: items.length === 0,
    };
  };

  const properties: JsonObject = {};
  const required: string[] = [];
  const groups = {
    params: group(parameters.filter((parameter) => parameter?.in === 'path')),
    query: group(parameters.filter((parameter) => parameter?.in === 'query')),
    headers: group(settableHeaders(catalog, operation)),
  };
  for (const [location, { schema, required: isRequired, empty }] of Object.entries(groups)) {
    if (!empty) {
      properties[location] = schema;
      if (isRequired) required.push(location);
    }
  }

  const requestBody = operation.requestBody as RequestBodyObject | undefined;
  const contentType = preferredMediaType(operation);
  const media = contentType ? requestBody?.content?.[contentType] : undefined;
  if (requestBody) {
    properties.body = bundler.convert(media?.schema || {});
    if (requestBody.required) required.push('body');
  }
  const example = media?.example ?? Object.values(media?.examples || {}).map((item: any) => item?.value)[0];

  const responses: JsonObject = {};
  for (const [status, value] of Object.entries((operation.responses || {}) as { [status: string]: ResponseObject })) {
    const content = value?.content || {};
    const type = Object.keys(content).find((candidate) => /json/.test(candidate)) || Object.keys(content)[0];
    responses[status] = {
      ...(value?.description ? { description: value.description } : {}),
      ...(type ? { contentType: type } : {}),
      ...(type && content[type]?.schema ? { schema: bundler.convert(content[type].schema) } : {}),
    };
  }

  const security = _.uniq(
    _.flatMap((operation.security || []) as JsonObject[], (requirement) => Object.keys(requirement)),
  );

  return toolSuccess({
    ...summarize(entry),
    ...(operation.description ? { description: operation.description } : {}),
    ...(entry.access === 'write' ? { destructive: entry.destructive } : {}),
    idempotent: entry.idempotent,
    callWith: callToolFor(state, entry),
    ...(security.length ? { security } : {}),
    ...(requestBody && contentType ? { contentType } : {}),
    arguments: {
      type: 'object',
      properties,
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    },
    ...(example !== undefined ? { example: { body: example } } : {}),
    responses,
    ...(Object.keys(bundler.defs).length ? { $defs: bundler.defs } : {}),
  });
}

/*
 * Call
 */

function findOperation(
  state: ServerState,
  catalog: Catalog,
  operationId: unknown,
): { entry: CatalogEntry } | { error: ToolResult } {
  if (typeof operationId !== 'string' || !operationId) {
    return { error: toolError('"operationId" is required. Find one with search_operations.') };
  }
  const entry = catalog.byId.get(operationId);
  if (entry) {
    return { entry };
  }
  if (catalog.hiddenWrites.has(operationId)) {
    return { error: toolError(`${operationId} is a write operation. This server exposes reads only.`) };
  }
  const notFound = ' Find operations with search_operations.';
  if (operationId.length > MAX_SUGGESTION_LENGTH) {
    return { error: toolError(`Unknown operation ${operationId.slice(0, MAX_SUGGESTION_LENGTH)}….${notFound}`) };
  }
  // only suggest operations that are exposed
  const lower = operationId.toLowerCase();
  const closest = _.minBy(Array.from(catalog.byId.keys()), (candidate) => distance(candidate.toLowerCase(), lower));
  const suggestion =
    closest && distance(closest.toLowerCase(), lower) <= Math.max(2, operationId.length / 3)
      ? ` Did you mean ${closest}?`
      : notFound;
  return { error: toolError(`Unknown operation ${operationId}.${suggestion}`) };
}

const CALL_ARGUMENTS = ['operationId', 'params', 'query', 'headers', 'body'];

async function callOperation(
  state: ServerState,
  catalog: Catalog,
  tool: string,
  args: JsonObject,
  request: McpRequest,
): Promise<ToolResult> {
  const found = findOperation(state, catalog, args.operationId);
  if ('error' in found) {
    return found.error;
  }
  const { entry } = found;
  const { operation, operationId } = entry;

  // the read tool only reads
  if (tool === TOOL_CALL_READ && entry.access !== 'read') {
    return toolError(`${operationId} is a write operation. Use ${TOOL_CALL_WRITE}.`);
  }
  if (tool === TOOL_CALL_WRITE && entry.access !== 'write') {
    return toolError(`${operationId} is a read operation. Use ${TOOL_CALL_READ}.`);
  }

  const unknown = Object.keys(args).filter((key) => !CALL_ARGUMENTS.includes(key));
  if (unknown.length) {
    return toolError(
      `Unknown argument${unknown.length > 1 ? 's' : ''} ${unknown.map((key) => `"${key}"`).join(', ')}. ` +
        'Arguments are grouped by where they go in the request: params, query, headers, body. ' +
        `Use ${TOOL_DESCRIBE} to see what ${operationId} takes.`,
    );
  }
  for (const location of ['params', 'query', 'headers']) {
    if (args[location] !== undefined && !_.isPlainObject(args[location])) {
      return toolError(`"${location}" must be an object.`);
    }
  }
  if (args.body !== undefined && !operation.requestBody) {
    return toolError(`${operationId} takes no body.`);
  }
  const method = operation.method.toUpperCase();
  if (args.body !== undefined && (method === 'GET' || method === 'HEAD')) {
    // not every server and framework passes such a body on
    return toolError(`${operationId} is a ${method} operation, which can't be sent a body.`);
  }
  if (hasNonFiniteNumber(args)) {
    // 1e999 is valid JSON, a number to the validator, and null once it is sent
    return toolError('Numbers in the arguments must be finite.');
  }

  // a call can only set the headers the operation declares, and never one that carries credentials
  const declared = new Map(
    settableHeaders(catalog, operation).map((parameter) => [parameter.name.toLowerCase(), parameter]),
  );
  const headers: { [name: string]: any } = {};
  for (const [name, value] of Object.entries((args.headers || {}) as JsonObject)) {
    if (!declared.has(name.toLowerCase())) {
      const names = Array.from(declared.values()).map((parameter) => parameter.name);
      return toolError(
        `Unknown header "${name}" for ${operationId}. ` +
          (names.length ? `Its header parameters are: ${names.join(', ')}.` : 'It has no header parameters.'),
      );
    }
    // HTTP drops the whitespace around a header value, so it is dropped before the value is validated
    headers[name.toLowerCase()] = trimmed(value);
  }

  // what the validator and the app read must be the same thing: no keys their parsers treat differently
  const queryParameters = new Set(
    ((operation.parameters || []) as ParameterObject[])
      .filter((parameter) => parameter?.in === 'query')
      .map((parameter) => parameter.name),
  );
  for (const [name, value] of Object.entries((args.query || {}) as JsonObject)) {
    if (isPrototypeKey(name) || (!queryParameters.has(name) && hasBrackets(name)) || hasUnsafeKey(value)) {
      return toolError(
        `Query parameter "${name}" can't be sent. ` +
          'Names with brackets or names of built-in object properties are not accepted.',
      );
    }
  }
  const query = { ...((args.query || {}) as JsonObject) };
  for (const parameter of (operation.parameters || []) as ParameterObject[]) {
    if (
      parameter?.in === 'query' &&
      parameter.content?.['application/json'] &&
      typeof query[parameter.name] === 'string'
    ) {
      // a string is a JSON string here too, never JSON source
      query[parameter.name] = JSON.stringify(query[parameter.name]);
    }
  }
  const mediaType = preferredMediaType(operation);
  const body = prepareBody(operationId, mediaType, args.body);
  if (body.error) {
    return toolError(body.error);
  }

  let outgoing: OutgoingRequest;
  try {
    outgoing = await buildRequest(state.target, {
      method: operation.method,
      path: fillPathTemplate(operation, (args.params || {}) as JsonObject),
      query: serializeQuery(query, operation.parameters as ParameterObject[]),
      headers,
      body: body.value,
      operation,
    });
  } catch (error) {
    // errors of the request builder explain the arguments. Anything else is not for the model
    return toolError(
      error instanceof Error && error.constructor === Error
        ? `${error.message}.`.replace(/\.\.$/, '.')
        : `The arguments for ${operationId} can't be turned into a request.`,
    );
  }
  // "." and ".." segments would be resolved on the way, into a different path than the one checked below
  if (outgoing.path.split('/').some((segment) => DOT_SEGMENT.test(segment))) {
    return toolError(`${operationId} can't be reached with these arguments. Check the path parameters.`);
  }
  if (outgoing.query && outgoing.query.split('&').length > MAX_QUERY_PAIRS) {
    // parsers stop reading there, each in its own way
    return toolError(`${operationId} can't be sent more than ${MAX_QUERY_PAIRS} query parameters.`);
  }
  if (!outgoing.headers['accept']) {
    outgoing.headers['accept'] = 'application/json, */*;q=0.5';
  }
  // credentials come from the MCP request, never from the model
  for (const name of catalog.credentialHeaders) {
    const value = header(request, name);
    if (value !== undefined) {
      outgoing.headers[name] = value;
    } else {
      delete outgoing.headers[name];
    }
  }

  // a tool call must never arrive at an MCP endpoint, whatever the app routes there
  outgoing.headers[CALL_HEADER] = '1';

  // the request must reach the operation it was built for, and no other
  const routed = routerRequest(state.target, outgoing);
  if (!reachesOnly(state, operation, routed)) {
    return toolError(`${operationId} can't be reached with these arguments. Check the path parameters.`);
  }

  // invalid arguments are never dispatched
  if (state.api.validator) {
    const validation = state.api.validator.validateRequest(
      { method: outgoing.method, path: routed.path, headers: outgoing.headers, body: outgoing.parsedBody },
      operation,
    );
    // the validator of the API reads one media type per operation. A body of another one is checked here
    const covered = validatorCovers(operation, mediaType);
    const errors = [
      ...(validation.errors || []).filter((error) => covered || !isBodyError(error)),
      ...(covered
        ? []
        : bodyErrors(state, operation, mediaType, isJsonMediaType(mediaType) ? args.body : outgoing.parsedBody)),
    ].map((error) => (error.keyword === 'parse' ? { ...error, message: 'must be valid JSON' } : error));
    if (errors.length) {
      const issues = _.uniqBy(errors.map(requestValidationIssue), (issue) => `${issue.location} ${issue.message}`);
      return toolError(
        `The arguments for ${operationId} are not valid:\n` +
          issues.map((issue) => `- ${issue.location}: ${issue.message}`).join('\n') +
          `\nUse ${TOOL_DESCRIBE} to see what ${operationId} takes.`,
      );
    }
  }

  let received: ReceivedResponse;
  const controller = new AbortController();
  const stop = () => controller.abort();
  // no timer for a timeout of 0 or Infinity: the call then waits as long as it takes
  const timer =
    Number.isFinite(state.timeout) && state.timeout > 0
      ? setTimeout(stop, Math.min(state.timeout, 2 ** 31 - 1))
      : undefined;
  request.signal?.addEventListener('abort', stop);
  try {
    if (request.signal?.aborted) {
      stop();
    }
    const sent = state.send({ ...outgoing, signal: controller.signal });
    // the race below may be over before this settles
    sent.catch(() => undefined);
    received = await Promise.race([
      sent,
      new Promise<never>((resolve, reject) => {
        const expired = () => reject(new Error('timeout'));
        if (controller.signal.aborted) {
          expired();
        }
        controller.signal.addEventListener('abort', expired);
      }),
    ]);
  } catch {
    return toolError(
      controller.signal.aborted
        ? `${operationId} did not answer in ${Math.round(state.timeout / 100) / 10} seconds. It may still complete.`
        : `The API failed to handle the request to ${operationId}.`,
    );
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener('abort', stop);
  }
  if (received.status === 401 && state.oauth) {
    throw new Unauthorized();
  }
  return responseResult(state, catalog, operation, received);
}

/**
 * Whether the request reaches the operation, and only that one, however the path is read. Frameworks hand the
 * path to the app as it was sent or decoded, and the router of the API then drops whitespace around it.
 */
function reachesOnly(state: ServerState, operation: Operation, routed: ReturnType<typeof routerRequest>): boolean {
  const match = (path: string) => {
    const matched = state.api.matchOperation({ ...routed, path });
    // operationIds can be used twice in a definition. The path and the method can't
    return matched ? matched.path === operation.path && matched.method === operation.method : undefined;
  };
  try {
    const [path] = routed.path.split('?');
    const decoded = decodeURI(path);
    const fullyDecoded = decodeURIComponent(path);
    return (
      match(routed.path) === true &&
      (decoded === path || match(decoded) === true) &&
      // a path with an encoded slash is fine, unless it is another operation once decoded
      (fullyDecoded === decoded || match(fullyDecoded) !== false)
    );
  } catch {
    return false;
  }
}

function trimmed(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.trim();
  }
  return Array.isArray(value) ? value.map((item) => (typeof item === 'string' ? item.trim() : item)) : value;
}

/**
 * Whether there is a number JSON can't carry anywhere in the value
 */
function hasNonFiniteNumber(value: unknown): boolean {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'number' && !Number.isFinite(item)) {
      return true;
    }
    if (item && typeof item === 'object') {
      for (const child of Object.values(item)) {
        pending.push(child);
      }
    }
  }
  return false;
}

const isPrototypeKey = (key: string) => key in Object.prototype;
const hasBrackets = (key: string) => key.includes('[') || key.includes(']');

/**
 * Whether a query value has object keys that query string parsers drop or restructure
 */
function hasUnsafeKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(hasUnsafeKey);
  }
  if (_.isPlainObject(value)) {
    return Object.entries(value as object).some(
      ([key, item]) => isPrototypeKey(key) || hasBrackets(key) || hasUnsafeKey(item),
    );
  }
  return false;
}

/**
 * The body to send. What gets validated and what gets sent must be the same value, so a body is only accepted in
 * a shape that has one encoding for its media type.
 */
function prepareBody(
  operationId: string,
  mediaType: string | undefined,
  body: unknown,
): { value?: unknown; error?: string } {
  if (body === undefined) {
    return {};
  }
  const type = baseMediaType(mediaType) || 'application/json';
  if (isJsonMediaType(type)) {
    // always encoded here: a string is a JSON string, never JSON source
    return { value: typeof body === 'string' ? JSON.stringify(body) : body };
  }
  if (FORM_MEDIA_TYPES.has(type)) {
    if (!_.isPlainObject(body)) {
      return { error: `"body" must be an object of form fields for ${operationId} (${type}).` };
    }
    const isScalar = (item: unknown) => ['string', 'number', 'boolean'].includes(typeof item);
    for (const [name, value] of Object.entries(body as object)) {
      if (
        isPrototypeKey(name) ||
        hasBrackets(name) ||
        /["\r\n]/.test(name) ||
        !(Array.isArray(value) ? value : [value]).every(isScalar)
      ) {
        return {
          error:
            `Form field "${name}" can't be sent. Field names can't have brackets, quotes or line breaks, or be ` +
            'names of built-in object properties, and values must be strings, numbers, booleans or arrays of them.',
        };
      }
    }
    if (type !== 'multipart/form-data') {
      return { value: body };
    }
    // multipart bodies are sent with CRLF line breaks. Validated the same way
    const lineBreaks = (item: unknown) => (typeof item === 'string' ? item.replace(/\r\n|\r|\n/g, '\r\n') : item);
    return {
      value: _.mapValues(body as object, (value) => (Array.isArray(value) ? value.map(lineBreaks) : lineBreaks(value))),
    };
  }
  // anything else is sent as text, as it is
  if (typeof body !== 'string') {
    return { error: `"body" must be a string for ${operationId} (${type}).` };
  }
  return { value: body };
}

// the media types the validator of the API reads a body schema from: the first one an operation has
const VALIDATED_MEDIA_TYPES = ['application/json', 'multipart/form-data', 'application/x-www-form-urlencoded'];

/**
 * Whether the validator of the API checks bodies of this media type for the operation
 */
function validatorCovers(operation: Operation, mediaType: string | undefined): boolean {
  const content = (operation.requestBody as RequestBodyObject | undefined)?.content || {};
  return mediaType === undefined || mediaType === VALIDATED_MEDIA_TYPES.find((type) => content[type]);
}

const isBodyError = (error: any) =>
  String(error?.instancePath || '').startsWith('/requestBody') ||
  error?.schemaPath === '#/requestBody' ||
  (!error?.instancePath && error?.params?.missingProperty === 'requestBody');

/**
 * Validates a body the validator of the API has no schema for: JSON and form bodies of a media type it doesn't
 * read, such as application/merge-patch+json, or of one it passes over for another media type of the operation.
 */
function bodyErrors(state: ServerState, operation: Operation, mediaType: string | undefined, body: unknown): any[] {
  const type = baseMediaType(mediaType);
  const validator = state.api.validator;
  if (!type || !validator || !(isJsonMediaType(type) || FORM_MEDIA_TYPES.has(type))) {
    // text and binary bodies are not validated
    return [];
  }
  let validators = state.bodyValidators.get(operation);
  if (!validators) {
    const requestBody = operation.requestBody as RequestBodyObject;
    // a copy: building a validator changes the schema it is given
    const schema = _.cloneDeep(requestBody?.content?.[mediaType as string]?.schema);
    if (schema && isJsonMediaType(type)) {
      withoutBinaryFormat(schema);
    }
    validators = schema
      ? (validator.buildRequestValidatorsForOperation({
          operationId: operation.operationId,
          path: operation.path,
          method: operation.method,
          requestBody: { required: requestBody.required, content: { 'application/json': { schema } } },
        } as any) as BodyValidator[]) || []
      : [];
    state.bodyValidators.set(operation, validators);
  }
  const errors: any[] = [];
  for (const validate of validators) {
    validate({ path: {}, query: {}, header: {}, cookie: {}, ...(body === undefined ? {} : { requestBody: body }) });
    errors.push(...(validate.errors || []));
  }
  return errors;
}

/**
 * In a JSON body a binary string is a string like any other. The validator would stop requiring it
 */
function withoutBinaryFormat(schema: unknown) {
  const seen = new Set<unknown>();
  const pending = [schema];
  while (pending.length) {
    const item = pending.pop() as any;
    if (!item || typeof item !== 'object' || seen.has(item)) {
      continue;
    }
    seen.add(item);
    if (item.type === 'string' && item.format === 'binary') {
      delete item.format;
    }
    pending.push(...Object.values(item));
  }
}

function responseResult(
  state: ServerState,
  catalog: Catalog,
  operation: Operation,
  received: ReceivedResponse,
): ToolResult {
  // headers the definition documents for this response are worth passing on
  const responses = (operation.responses || {}) as { [status: string]: ResponseObject };
  const documented = responses[received.status] || responses[`${String(received.status)[0]}XX`] || responses['default'];
  const allowed = new Set([
    ...RESPONSE_HEADERS,
    ...Object.keys(documented?.headers || {}).map((name) => name.toLowerCase()),
  ]);
  const headers: { [name: string]: string } = {};
  for (const [name, value] of Object.entries(received.headers || {})) {
    const key = name.toLowerCase();
    if (allowed.has(key) && !HIDDEN_RESPONSE_HEADERS.has(key) && !catalog.credentialHeaders.has(key)) {
      headers[key] = String(value);
    }
  }

  const structured: JsonObject = { status: received.status, headers };
  const body = received.body;
  if (received.cutOff && !Buffer.isBuffer(body)) {
    // reading stopped at the limit. How much more there was is only known when the response said so
    const length = Number(received.headers?.['content-length']);
    const known = Number.isSafeInteger(length) && length > state.maxResponseBytes;
    structured.body = typeof body === 'string' ? body : JSON.stringify(body);
    structured.truncated = true;
    if (known) {
      structured.bytes = length;
    }
    structured.note =
      `The response body is ${known ? `${length} bytes` : `larger than ${state.maxResponseBytes} bytes`}. ` +
      `Only the first ${state.maxResponseBytes} are included, as text.`;
  } else if (Buffer.isBuffer(body)) {
    structured.body = null;
    if (!received.cutOff) {
      structured.bytes = body.length;
    }
    structured.note = 'The response body is binary and was left out.';
  } else if (body !== undefined) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const bytes = Buffer.byteLength(text ?? '');
    if (bytes > state.maxResponseBytes) {
      structured.body = Buffer.from(text).subarray(0, state.maxResponseBytes).toString();
      structured.truncated = true;
      structured.bytes = bytes;
      structured.note = `The response body is ${bytes} bytes. Only the first ${state.maxResponseBytes} are included, as text.`;
    } else {
      structured.body = body;
    }
  }
  return toolSuccess(structured, received.status >= 400);
}

/*
 * Tools
 */

interface ToolResult {
  content: { type: 'text'; text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
  [key: string]: unknown;
}

/**
 * Something the model got wrong and can fix: reported as a result, so the model sees it
 */
function toolError(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function toolSuccess(structured: JsonObject, isError = false): ToolResult {
  return {
    // the same content as text, for clients that don't read structured content
    content: [{ type: 'text', text: JSON.stringify(structured) }],
    structuredContent: structured,
    ...(isError ? { isError: true } : {}),
  };
}

async function callTool(
  state: ServerState,
  catalog: Catalog,
  tool: string,
  args: unknown,
  request: McpRequest,
): Promise<ToolResult> {
  if (!_.isPlainObject(args)) {
    return toolError('The arguments must be an object.');
  }
  switch (tool) {
    case TOOL_SEARCH:
      return searchOperations(catalog, args as JsonObject);
    case TOOL_DESCRIBE:
      return describeOperation(state, catalog, args as JsonObject);
    default:
      return callOperation(state, catalog, tool, args as JsonObject, request);
  }
}

function apiOverview(catalog: Catalog): string {
  const tags = new Map<string, number>();
  for (const entry of catalog.entries) {
    for (const tag of entry.operation.tags || []) {
      tags.set(tag, (tags.get(tag) || 0) + 1);
    }
  }
  const tagList = Array.from(tags.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([tag, count]) => `${tag} (${count})`)
    .join(', ');
  const description = catalog.info.description ? ` ${_.truncate(catalog.info.description, { length: 300 })}` : '';
  return (
    `${catalog.info.title} ${catalog.info.version}.${description} ` +
    `${catalog.entries.length} operation${catalog.entries.length === 1 ? '' : 's'}.` +
    (tagList ? ` Tags: ${tagList}.` : '')
  );
}

function callToolNames(state: ServerState): string[] {
  if (!state.split) {
    return [TOOL_CALL];
  }
  return state.access === 'read-write' ? [TOOL_CALL_READ, TOOL_CALL_WRITE] : [TOOL_CALL_READ];
}

function defaultInstructions(state: ServerState, catalog: Catalog): string {
  return (
    `This server gives access to the ${catalog.info.title} API. ` +
    `Find operations with ${TOOL_SEARCH}, read the contract of one with ${TOOL_DESCRIBE}, ` +
    `then call it with ${callToolNames(state).join(' or ')}. ` +
    'Arguments are grouped by where they go in the HTTP request: params, query, headers, body.' +
    (state.access === 'read' ? ' Only read operations are available.' : '')
  );
}

function toolDefinitions(state: ServerState, catalog: Catalog) {
  const readWrite = state.access === 'read-write';
  const callInput = {
    type: 'object',
    properties: {
      operationId: { type: 'string', description: 'The operationId of the operation to call.' },
      params: { type: 'object', description: 'Path parameters, by name.' },
      query: { type: 'object', description: 'Query parameters, by name.' },
      headers: { type: 'object', description: 'Header parameters the operation declares, by name.' },
      body: { description: 'The request body.' },
    },
    required: ['operationId'],
    additionalProperties: false,
  };
  const callOutput = {
    type: 'object',
    properties: {
      status: { type: 'integer', description: 'The HTTP status code.' },
      headers: { type: 'object', additionalProperties: { type: 'string' } },
      body: { description: 'The response body. JSON is parsed.' },
      truncated: { type: 'boolean' },
      bytes: { type: 'integer' },
      note: { type: 'string' },
    },
    required: ['status', 'headers'],
  };
  const callHelp =
    `Get the arguments from ${TOOL_DESCRIBE} first. They are grouped by where they go in the HTTP request: ` +
    'params (path parameters), query, headers and body. Returns the HTTP status, headers and body.';

  const tools: JsonObject[] = [
    {
      name: TOOL_SEARCH,
      title: 'Search operations',
      description:
        `Search the operations of this API by keyword. ${apiOverview(catalog)} ` +
        'Returns operationIds with their method, path and summary. Without a query, lists every operation.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keywords, like "create pet" or "invoices".' },
          tag: { type: 'string', description: 'Only operations with this tag.' },
          ...(readWrite
            ? { access: { type: 'string', enum: ['read', 'write'], description: 'Only reads, or only writes.' } }
            : {}),
          limit: { type: 'integer', minimum: 1, maximum: MAX_SEARCH_LIMIT, default: DEFAULT_SEARCH_LIMIT },
          cursor: { type: 'string', description: 'The nextCursor of the previous result, to get the next page.' },
        },
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          operations: { type: 'array', items: { type: 'object' } },
          total: { type: 'integer' },
          nextCursor: { type: 'string' },
        },
        required: ['operations', 'total'],
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    {
      name: TOOL_DESCRIBE,
      title: 'Describe operation',
      description:
        'Get the contract of one operation: the JSON Schema of its arguments, its responses, ' +
        'and which tool to call it with. Use it before calling an operation.',
      inputSchema: {
        type: 'object',
        properties: { operationId: { type: 'string', description: `An operationId from ${TOOL_SEARCH}.` } },
        required: ['operationId'],
        additionalProperties: false,
      },
      outputSchema: { type: 'object' },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
  ];

  if (!state.split) {
    tools.push({
      name: TOOL_CALL,
      title: 'Call operation',
      description: `Call an operation of this API. ${callHelp}`,
      inputSchema: callInput,
      outputSchema: callOutput,
      annotations: readWrite
        ? { readOnlyHint: false, destructiveHint: true, idempotentHint: false }
        : { readOnlyHint: true, idempotentHint: true },
    });
    return tools;
  }
  tools.push({
    name: TOOL_CALL_READ,
    title: 'Call read operation',
    description: `Call an operation that reads from this API and changes nothing. ${callHelp}`,
    inputSchema: callInput,
    outputSchema: callOutput,
    annotations: { readOnlyHint: true, idempotentHint: true },
  });
  if (readWrite) {
    tools.push({
      name: TOOL_CALL_WRITE,
      title: 'Call write operation',
      description: `Call an operation that creates, changes or deletes something in this API. ${callHelp}`,
      inputSchema: callInput,
      outputSchema: callOutput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    });
  }
  return tools;
}
