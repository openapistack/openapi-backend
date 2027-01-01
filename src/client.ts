// library code, any is fine
/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Internal module: builds HTTP requests for operations and sends them into the app that serves the API.
 *
 * Shared by openapi-backend/testing and openapi-backend/mcp. Not part of the public API: it can change in any release.
 *
 * @internal
 */

import * as http from 'http';
import { randomUUID } from 'crypto';
import type { AddressInfo } from 'net';
import * as _ from 'lodash';
import type { ErrorObject } from 'ajv';
import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';
import type { OpenAPIBackend } from './backend';
import type { Operation, Request as BackendRequest } from './router';

type ParameterObject = OpenAPIV3.ParameterObject | OpenAPIV3_1.ParameterObject;
type RequestBodyObject = OpenAPIV3.RequestBodyObject | OpenAPIV3_1.RequestBodyObject;

/**
 * What requests are built for: the api, and the path the app serves it at
 */
export interface RequestTarget {
  api: OpenAPIBackend<any>;
  /** the path the app serves the API at (default: api.apiRoot) */
  basePath?: string;
}

/**
 * The request the client sent. Also a valid openapi-backend Request object.
 */
export interface SentRequest {
  /** the HTTP method, in uppercase */
  method: string;
  /** the path, without the query string */
  path: string;
  /** the path, with the query string */
  url: string;
  /** the query string, without the leading ? */
  query: string;
  /** the request headers, with lowercase names */
  headers: { [name: string]: string };
  /** the encoded request body */
  body?: string | Buffer;
}

/**
 * What adapters and transformResponse() return
 */
export interface AdapterResponse {
  status: number;
  headers?: { [name: string]: string | string[] | number | undefined };
  /** strings and Buffers are parsed according to the content-type header. Other values are used as they are. */
  body?: unknown;
}

export type MaybePromise<T> = T | Promise<T>;

/**
 * A custom adapter: sends a request to your app and returns its response
 */
export interface AppAdapter {
  send(request: SentRequest): MaybePromise<AdapterResponse | Response>;
}

export type NodeRequestListener = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/**
 * What can be passed as the `app` option of createTestClient() and createMcpServer()
 */
export type App =
  | string
  | URL
  | AppAdapter
  | NodeRequestListener
  | http.Server
  | { callback(): NodeRequestListener }
  | { inject(options: any): Promise<any> }
  | { fetch(request: Request, ...args: any[]): MaybePromise<Response> };

export interface OutgoingRequest extends SentRequest {
  /** the body the way a body parser would pass it to api.handleRequest() */
  parsedBody?: unknown;
  /** stops the request, where the transport can stop one */
  signal?: AbortSignal;
}

/** header values, serialized with the simple style */
export type HeaderValues = { [name: string]: string | number | boolean | string[] | undefined };
/** cookie values, sent in the Cookie header */
export type CookieValues = { [name: string]: string | number | boolean | undefined };

export interface RequestParts {
  method: string;
  path: string;
  query: string;
  headers?: HeaderValues;
  cookies?: CookieValues;
  body?: unknown;
  contentType?: string;
  operation?: Operation;
  raw?: boolean;
}

export async function buildRequest(target: RequestTarget, parts: RequestParts): Promise<OutgoingRequest> {
  const method = parts.method.toUpperCase();
  const path = parts.raw ? parts.path : joinPaths(basePathOf(target), parts.path);
  const headers = normalizeHeaders(parts.headers, parts.operation);

  const cookies = serializeCookies(parts.cookies);
  if (cookies) {
    headers['cookie'] = headers['cookie'] ? `${headers['cookie']}; ${cookies}` : cookies;
  }

  const contentType =
    parts.contentType || baseMediaType(headers['content-type']) || preferredMediaType(parts.operation);
  const body = await encodeBody(parts.body, contentType);
  if (body.contentType && (!headers['content-type'] || body.contentType.startsWith('multipart/'))) {
    // multipart bodies need the boundary the encoder picked
    headers['content-type'] = body.contentType;
  }
  if (body.encoded !== undefined) {
    headers['content-length'] = String(Buffer.byteLength(body.encoded));
  }

  return {
    method,
    path,
    url: parts.query ? `${path}?${parts.query}` : path,
    query: parts.query,
    headers,
    body: body.encoded,
    parsedBody: body.parsed,
  };
}

export function basePathOf(target: RequestTarget) {
  return target.basePath ?? target.api.apiRoot ?? '/';
}

export function joinPaths(base: string, path: string) {
  const prefix = base.replace(/\/+$/, '');
  return `${prefix}${path.startsWith('/') ? '' : '/'}${path}`;
}

/**
 * The request as the router sees it: basePath replaced with the apiRoot
 */
export function routerRequest(
  target: RequestTarget,
  request: Pick<SentRequest, 'method' | 'path' | 'query' | 'headers'>,
): BackendRequest {
  const basePath = basePathOf(target).replace(/\/+$/, '');
  const apiRoot = (target.api.apiRoot || '/').replace(/\/+$/, '');
  let path = request.path;
  if (basePath !== apiRoot && (path === basePath || path.startsWith(`${basePath}/`))) {
    path = joinPaths(apiRoot || '/', path.slice(basePath.length) || '/');
  }
  return {
    method: request.method,
    path: request.query ? `${path}?${request.query}` : path,
    headers: request.headers,
  };
}

export function fillPathTemplate(operation: Operation, params: { [name: string]: unknown }) {
  const parameters = (operation.parameters || []) as ParameterObject[];
  const names = (operation.path.match(/\{[^}]+\}/g) || []).map((token) => token.slice(1, -1));
  for (const name of Object.keys(params)) {
    if (!names.includes(name) && params[name] !== undefined) {
      throw new Error(
        `Unknown path parameter "${name}" for ${operation.operationId} (${operation.method.toUpperCase()} ${operation.path}). ` +
          (names.length ? `Its path parameters are: ${names.join(', ')}` : 'It has no path parameters'),
      );
    }
  }
  return operation.path.replace(/\{([^}]+)\}/g, (_token, name: string) => {
    const value = params[name];
    if (value === undefined || value === null) {
      throw new Error(
        `Missing path parameter "${name}" for ${operation.operationId} (${operation.method.toUpperCase()} ${operation.path})`,
      );
    }
    const parameter = parameters.find((param) => param.in === 'path' && param.name === name);
    return serializePathParameter(name, value, parameter);
  });
}

export const encode = (value: unknown) =>
  encodeURIComponent(_.isPlainObject(value) || Array.isArray(value) ? JSON.stringify(value) : String(value));

export function serializePathParameter(name: string, value: unknown, parameter?: ParameterObject) {
  const style = parameter?.style || 'simple';
  const explode = parameter?.explode ?? false;
  if (Array.isArray(value)) {
    const items = value.map(encode);
    if (style === 'label') return `.${items.join(explode ? '.' : ',')}`;
    if (style === 'matrix') return explode ? items.map((item) => `;${name}=${item}`).join('') : `;${name}=${items}`;
    return items.join(',');
  }
  if (_.isPlainObject(value)) {
    const entries = Object.entries(value as object);
    const pairs = entries.map(([key, val]) => `${encode(key)}=${encode(val)}`);
    const flat = _.flatten(entries).map(encode);
    if (style === 'label') return `.${explode ? pairs.join('.') : flat.join(',')}`;
    if (style === 'matrix') return explode ? pairs.map((pair) => `;${pair}`).join('') : `;${name}=${flat.join(',')}`;
    return explode ? pairs.join(',') : flat.join(',');
  }
  if (style === 'label') return `.${encode(value)}`;
  if (style === 'matrix') return `;${name}=${encode(value)}`;
  return encode(value);
}

export function serializeQuery(query: { [name: string]: unknown } | undefined, parameters: ParameterObject[] = []) {
  const pairs: string[] = [];
  for (const [name, value] of Object.entries(query || {})) {
    if (value === undefined) {
      continue;
    }
    const key = encodeURIComponent(name);
    const parameter = parameters.find((param) => param.in === 'query' && param.name === name);
    if (parameter?.content) {
      pairs.push(`${key}=${encodeURIComponent(typeof value === 'string' ? value : JSON.stringify(value))}`);
      continue;
    }
    const style = parameter?.style || 'form';
    const explode = parameter?.explode ?? style === 'form';
    if (value === null) {
      pairs.push(`${key}=`);
    } else if (Array.isArray(value)) {
      if (explode && style === 'form') {
        pairs.push(...value.map((item) => `${key}=${encode(item)}`));
      } else {
        const delimiter = style === 'spaceDelimited' ? '%20' : style === 'pipeDelimited' ? '|' : ',';
        pairs.push(`${key}=${value.map(encode).join(delimiter)}`);
      }
    } else if (_.isPlainObject(value)) {
      const entries = Object.entries(value as object);
      if (style === 'deepObject') {
        pairs.push(...entries.map(([prop, val]) => `${key}[${encodeURIComponent(prop)}]=${encode(val)}`));
      } else if (explode) {
        pairs.push(...entries.map(([prop, val]) => `${encodeURIComponent(prop)}=${encode(val)}`));
      } else {
        pairs.push(`${key}=${_.flatten(entries).map(encode).join(',')}`);
      }
    } else {
      pairs.push(`${key}=${encode(value)}`);
    }
  }
  return pairs.join('&');
}

/**
 * Header parameters use the simple style: arrays and objects are sent as comma separated values
 */
export function serializeSimple(value: unknown, explode = false): string {
  if (Array.isArray(value)) {
    return value.map((item) => serializeSimple(item)).join(',');
  }
  if (_.isPlainObject(value)) {
    const entries = Object.entries(value as object);
    return explode
      ? entries.map(([key, val]) => `${key}=${serializeSimple(val)}`).join(',')
      : _.flatten(entries)
          .map((item) => serializeSimple(item))
          .join(',');
  }
  return String(value);
}

export function normalizeHeaders(headers: HeaderValues = {}, operation?: Operation) {
  const parameters = ((operation?.parameters || []) as ParameterObject[]).filter((param) => param.in === 'header');
  const normalized: { [name: string]: string } = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue;
    }
    const parameter = parameters.find((param) => param.name.toLowerCase() === name.toLowerCase());
    normalized[name.toLowerCase()] = serializeSimple(value, parameter?.explode);
  }
  return normalized;
}

export function serializeCookies(cookies: CookieValues = {}) {
  return Object.entries(cookies)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${encodeURIComponent(serializeSimple(value))}`)
    .join('; ');
}

export function baseMediaType(contentType?: string) {
  return contentType ? contentType.split(';')[0].trim().toLowerCase() : undefined;
}

export function isJsonMediaType(mediaType?: string) {
  return Boolean(mediaType && /^application\/(.+\+)?json$/.test(baseMediaType(mediaType)));
}

export function preferredMediaType(operation?: Operation): string | undefined {
  const requestBody = operation?.requestBody as RequestBodyObject | undefined;
  const mediaTypes = Object.keys(requestBody?.content || {});
  return mediaTypes.find((type) => type === 'application/json') || mediaTypes.find(isJsonMediaType) || mediaTypes[0];
}

export interface EncodedBody {
  encoded?: string | Buffer;
  parsed?: unknown;
  contentType?: string;
}

export async function encodeBody(body: unknown, mediaType?: string): Promise<EncodedBody> {
  if (body === undefined) {
    return {};
  }
  if (typeof body === 'string' || Buffer.isBuffer(body)) {
    return { encoded: body, parsed: body, contentType: mediaType };
  }
  if (body instanceof Uint8Array) {
    return { encoded: Buffer.from(body), parsed: Buffer.from(body), contentType: mediaType };
  }
  if (body instanceof URLSearchParams) {
    return {
      encoded: body.toString(),
      parsed: formFields(body),
      contentType: mediaType || 'application/x-www-form-urlencoded',
    };
  }
  if (body instanceof FormData) {
    return encodeFormData(body);
  }

  const type = baseMediaType(mediaType) || 'application/json';
  if (type === 'application/x-www-form-urlencoded') {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(body as object)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item !== undefined) params.append(key, _.isPlainObject(item) ? JSON.stringify(item) : String(item));
      }
    }
    return { encoded: params.toString(), parsed: formFields(params), contentType: mediaType };
  }
  if (type === 'multipart/form-data') {
    const form = new FormData();
    for (const [key, value] of Object.entries(body as object)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (item === undefined) continue;
        if (Buffer.isBuffer(item) || item instanceof Uint8Array) form.append(key, new Blob([item]), key);
        else if (item instanceof Blob) form.append(key, item);
        else form.append(key, _.isPlainObject(item) ? JSON.stringify(item) : String(item));
      }
    }
    return encodeFormData(form);
  }
  if (type.startsWith('text/') && !_.isPlainObject(body) && !Array.isArray(body)) {
    return { encoded: String(body), parsed: String(body), contentType: mediaType };
  }
  return { encoded: JSON.stringify(body), parsed: body, contentType: mediaType || 'application/json' };
}

export async function encodeFormData(form: FormData): Promise<EncodedBody> {
  // let the platform encode the multipart body and pick a boundary
  const encoded = new Response(form);
  return {
    encoded: Buffer.from(await encoded.arrayBuffer()),
    parsed: formFields(form),
    contentType: encoded.headers.get('content-type') || undefined,
  };
}

/**
 * Form fields the way body parsers pass them on: strings, with arrays for repeated fields. Files are left out.
 */
export function formFields(form: FormData | URLSearchParams) {
  const fields: { [name: string]: string | string[] } = {};
  form.forEach((value: unknown, name: string) => {
    if (typeof value !== 'string') return;
    const existing = fields[name];
    fields[name] = existing === undefined ? value : ([] as string[]).concat(existing, value);
  });
  return fields;
}

/*
 * Transports
 */

export interface ReceivedResponse {
  status: number;
  headers: { [name: string]: string };
  body: unknown;
  /** set when the content-type says JSON, but the body isn't valid JSON */
  invalidJson?: boolean;
  /** set when reading stopped at the size limit, and the body is only its start */
  cutOff?: boolean;
}

/** turns what api.handleRequest() returns into a response */
export type TransformResponse = (result: any) => MaybePromise<AdapterResponse | Response>;

export interface Transport {
  /** whether requests are handled in the same process, so the client can see what openapi-backend did */
  inProcess: boolean;
  send(request: OutgoingRequest): Promise<ReceivedResponse>;
}

export function createTransport(
  api: OpenAPIBackend<any>,
  app: App | undefined,
  transformResponse: TransformResponse | undefined,
  caller: { name: string; docs: string; maxResponseBytes?: number } = {
    name: 'createTestClient()',
    docs: 'https://openapistack.co/docs/openapi-backend/testing/frameworks',
  },
): Transport {
  // where the transport reads the response itself, it stops reading after this many bytes
  const limit = caller.maxResponseBytes;
  if (app === undefined) {
    if (typeof transformResponse !== 'function') {
      throw new TypeError(
        `${caller.name}: pass the app that serves your API as \`app\`, or a \`transformResponse\` function that turns ` +
          `what api.handleRequest() returns into a response. See ${caller.docs}`,
      );
    }
    return {
      inProcess: true,
      send: async (request) => {
        const result = await api.handleRequest({
          method: request.method,
          path: request.url,
          headers: request.headers,
          body: request.parsedBody,
        });
        return readResponse(await transformResponse(result), limit);
      },
    };
  }

  if (typeof app === 'string' || app instanceof URL) {
    const baseUrl = String(app).replace(/\/+$/, '');
    return {
      inProcess: false,
      send: async (request) => readFetchResponse(await fetch(`${baseUrl}${request.url}`, fetchInit(request)), limit),
    };
  }

  const candidate = app as any;
  if (typeof candidate.send === 'function') {
    return {
      inProcess: true,
      send: async (request) => readResponse(await candidate.send(toSentRequest(request)), limit),
    };
  }
  if (typeof candidate.inject === 'function') {
    // Fastify, Hapi
    return {
      inProcess: true,
      send: async (request) => {
        const res = await candidate.inject({
          method: request.method,
          url: request.url,
          headers: request.headers,
          payload: request.body,
        });
        return readResponse({
          status: res.statusCode,
          headers: res.headers,
          body: res.rawPayload ?? res.payload,
        });
      },
    };
  }
  if (typeof candidate.fetch === 'function') {
    // Hono, Elysia and other apps built on the fetch API
    return {
      inProcess: true,
      send: async (request) =>
        readFetchResponse(
          await candidate.fetch(new Request(`http://localhost${request.url}`, fetchInit(request))),
          limit,
        ),
    };
  }
  if (typeof candidate.callback === 'function') {
    // Koa
    return nodeTransport(candidate.callback(), limit);
  }
  if (app instanceof http.Server) {
    const [listener] = app.listeners('request') as NodeRequestListener[];
    if (!listener) {
      throw new TypeError(`${caller.name}: the http.Server passed as \`app\` has no request listener`);
    }
    return nodeTransport(listener, limit);
  }
  if (typeof app === 'function') {
    // Express, Connect and other Node.js request listeners
    return nodeTransport(app as NodeRequestListener, limit);
  }
  throw new TypeError(`${caller.name}: unsupported \`app\`. See ${caller.docs}`);
}

export function toSentRequest(request: OutgoingRequest): SentRequest {
  return _.omit(request, ['parsedBody', 'signal']) as SentRequest;
}

export function fetchInit(request: OutgoingRequest): RequestInit {
  const hasBody = request.body !== undefined && request.method !== 'GET' && request.method !== 'HEAD';
  return {
    method: request.method,
    headers: _.omit(request.headers, ['content-length']),
    body: hasBody ? request.body : undefined,
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

/**
 * Serves a Node.js request listener on a random local port, and sends requests to it
 */
export function nodeTransport(listener: NodeRequestListener, limit?: number): Transport {
  let address: Promise<AddressInfo> | undefined;
  const listen = () => {
    if (!address) {
      address = new Promise<AddressInfo>((resolve, reject) => {
        const server = http.createServer(listener);
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          // don't keep the test process alive
          server.unref();
          resolve(server.address() as AddressInfo);
        });
      });
    }
    return address;
  };

  return {
    inProcess: true,
    send: async (request) => {
      const { port } = await listen();
      return new Promise<ReceivedResponse>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            method: request.method,
            path: request.url,
            headers: request.headers,
            agent: false,
            ...(request.signal ? { signal: request.signal } : {}),
          },
          (res) => {
            const chunks: Buffer[] = [];
            let size = 0;
            let cutOff = false;
            const finish = () => {
              try {
                const response = {
                  status: res.statusCode || 0,
                  headers: res.headers as any,
                  body: Buffer.concat(chunks),
                };
                resolve({ ...readResponse(response), ...(cutOff ? { cutOff } : {}) });
              } catch (error) {
                // a body too large to turn into a string, for example
                reject(error);
              }
            };
            res.on('data', (chunk: Buffer) => {
              if (cutOff) {
                return;
              }
              if (limit !== undefined && size + chunk.length > limit) {
                // enough: stop reading, so a response without an end can't fill the memory
                chunks.push(chunk.subarray(0, limit - size));
                cutOff = true;
                res.destroy();
                finish();
                return;
              }
              size += chunk.length;
              chunks.push(chunk);
            });
            res.on('error', (error) => (cutOff ? undefined : reject(error)));
            res.on('end', finish);
          },
        );
        req.on('error', reject);
        if (request.body !== undefined) {
          req.write(request.body);
        }
        req.end();
      });
    },
  };
}

/*
 * Reading responses
 */

export async function readFetchResponse(response: Response, limit?: number): Promise<ReceivedResponse> {
  const headers: { [name: string]: string } = {};
  response.headers.forEach((value, name) => {
    const key = name.toLowerCase();
    headers[key] = headers[key] ? `${headers[key]}, ${value}` : value;
  });
  if (limit === undefined || !response.body) {
    return readResponse({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  }
  // stop reading after the limit, so a response without an end can't fill the memory
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  let cutOff = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) {
      break;
    }
    if (size + value.length > limit) {
      chunks.push(Buffer.from(value.subarray(0, limit - size)));
      cutOff = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    size += value.length;
    chunks.push(Buffer.from(value));
  }
  return {
    ...readResponse({ status: response.status, headers, body: Buffer.concat(chunks) }),
    ...(cutOff ? { cutOff } : {}),
  };
}

export function readResponse(response: AdapterResponse | Response, limit?: number): any {
  if (typeof Response !== 'undefined' && response instanceof Response) {
    return readFetchResponse(response, limit);
  }
  if (!response || typeof (response as AdapterResponse).status !== 'number') {
    throw new TypeError(
      `Expected a response like { status, headers, body }, got ${JSON.stringify(response)?.slice(0, 200)}`,
    );
  }
  const { status, headers: rawHeaders = {}, body } = response as AdapterResponse;
  const headers: { [name: string]: string } = {};
  for (const [name, value] of Object.entries(rawHeaders)) {
    if (value !== undefined) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    }
  }
  return { status, headers, ...parseBody(body, headers['content-type']) };
}

export function parseBody(body: unknown, contentType?: string): { body: unknown; invalidJson?: boolean } {
  if (typeof body !== 'string' && !Buffer.isBuffer(body)) {
    return { body };
  }
  if (body.length === 0) {
    return { body: undefined };
  }
  const type = baseMediaType(contentType);
  if (isJsonMediaType(type)) {
    const text = body.toString();
    try {
      return { body: JSON.parse(text) };
    } catch {
      return { body: text, invalidJson: true };
    }
  }
  if (Buffer.isBuffer(body) && type && !isTextMediaType(type)) {
    return { body };
  }
  return { body: body.toString() };
}

export function isTextMediaType(type: string) {
  return (
    type.startsWith('text/') ||
    /[/+](json|xml)$/.test(type) ||
    ['application/javascript', 'application/x-www-form-urlencoded', 'application/graphql'].includes(type)
  );
}

export const initializing = new WeakMap<object, Promise<unknown>>();

export async function initialize(api: OpenAPIBackend<any>) {
  if (api.initialized) {
    return;
  }
  if (!initializing.has(api)) {
    initializing.set(api, api.init());
  }
  await initializing.get(api);
}

export function unknownOperationMessage(api: OpenAPIBackend<any>, operationId: string) {
  const operationIds = api
    .getOperations()
    .map((operation) => operation.operationId)
    .filter(Boolean) as string[];
  const closest = _.minBy(operationIds, (candidate) => distance(candidate.toLowerCase(), operationId.toLowerCase()));
  const suggestion =
    closest && distance(closest.toLowerCase(), operationId.toLowerCase()) <= Math.max(2, operationId.length / 3)
      ? ` Did you mean "${closest}"?`
      : '';
  return `Unknown operationId "${operationId}".${suggestion}`;
}

/**
 * Levenshtein distance
 */
export function distance(a: string, b: string) {
  let previous = Array.from({ length: b.length + 1 }, (_value, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/*
 * Validation issues
 */

/**
 * A problem found by validation, with a readable location
 */
export interface ValidationIssue {
  /** where the problem is, like body.name, headers.x-rate-limit or status */
  location: string;
  message: string;
}

/**
 * Turns a JSON pointer into a readable location, like body.tags[0].name
 */
export function readableLocation(prefix: string, pointer: string, property?: string) {
  const segments = pointer
    .split('/')
    .slice(1)
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (property !== undefined) {
    segments.push(property);
  }
  return segments.reduce((location, segment) => {
    if (/^\d+$/.test(segment)) return `${location}[${segment}]`;
    if (/^[A-Za-z_$][\w$-]*$/.test(segment)) return location ? `${location}.${segment}` : segment;
    return `${location}[${JSON.stringify(segment)}]`;
  }, prefix);
}

export function errorMessage(error: ErrorObject) {
  if (error.keyword === 'enum' && Array.isArray((error.params as any)?.allowedValues)) {
    return `${error.message}: ${(error.params as any).allowedValues.join(', ')}`;
  }
  return error.message || error.keyword;
}

export function schemaIssue(prefix: string, error: ErrorObject): ValidationIssue {
  const params = (error.params || {}) as any;
  const property = error.keyword === 'required' ? params.missingProperty : undefined;
  const extra = error.keyword === 'additionalProperties' ? params.additionalProperty : undefined;
  return {
    location: readableLocation(prefix, error.instancePath || '', property ?? extra),
    message: errorMessage(error),
  };
}

/**
 * Request validation errors point into { path, query, header, cookie, requestBody }
 */
export function requestValidationIssue(error: ErrorObject): ValidationIssue {
  const issue = schemaIssue('', error);
  const location = issue.location
    .replace(/^requestBody/, 'body')
    .replace(/^path\b/, 'params')
    .replace(/^header\b/, 'headers')
    .replace(/^cookie\b/, 'cookies');
  return { ...issue, location: location || 'body' };
}

/*
 * AWS Lambda
 */

/**
 * Options for lambda()
 */
export interface LambdaAdapterOptions {
  /** 'v1' for API Gateway REST API events, 'v2' for HTTP API and function URL events (default: 'v1') */
  event?: 'v1' | 'v2';
  /** properties of the Lambda context object passed to the handler */
  context?: { [key: string]: unknown };
}

export type LambdaHandler = (event: any, context: any, callback?: (error?: unknown, result?: any) => void) => any;

/**
 * Creates an adapter that sends requests to an AWS Lambda handler as API Gateway events
 *
 * @param handler - the Lambda handler
 * @param options - the event format and Lambda context
 */
export function lambda(handler: LambdaHandler, options: LambdaAdapterOptions = {}): AppAdapter {
  const version = options.event || 'v1';
  return {
    async send(request) {
      const requestId = randomUUID();
      const event = version === 'v2' ? lambdaEventV2(request, requestId) : lambdaEventV1(request, requestId);
      const context = {
        callbackWaitsForEmptyEventLoop: true,
        functionName: 'openapi-backend-test',
        functionVersion: '$LATEST',
        invokedFunctionArn: 'arn:aws:lambda:us-east-1:000000000000:function:openapi-backend-test',
        memoryLimitInMB: '128',
        awsRequestId: requestId,
        logGroupName: '/aws/lambda/openapi-backend-test',
        logStreamName: 'openapi-backend-test',
        getRemainingTimeInMillis: () => 30000,
        ...options.context,
      };
      const result = await new Promise<any>((resolve, reject) => {
        const callback = (error?: unknown, value?: unknown) => (error ? reject(error) : resolve(value));
        try {
          const returned = handler(event, context, callback);
          if (returned && typeof returned.then === 'function') {
            returned.then(resolve, reject);
          } else if (handler.length < 3) {
            resolve(returned);
          }
        } catch (error) {
          reject(error);
        }
      });
      return lambdaResponse(result, version);
    },
  };
}

export function encodeLambdaBody(request: SentRequest) {
  if (request.body === undefined) {
    return { body: null, isBase64Encoded: false };
  }
  const type = baseMediaType(request.headers['content-type']);
  if (Buffer.isBuffer(request.body) && !(type && isTextMediaType(type))) {
    return { body: request.body.toString('base64'), isBase64Encoded: true };
  }
  return { body: request.body.toString(), isBase64Encoded: false };
}

export function lambdaEventV1(request: SentRequest, requestId: string) {
  const query = new URLSearchParams(request.query);
  const multiValueQuery: { [name: string]: string[] } = {};
  query.forEach((value, name) => {
    multiValueQuery[name] = [...(multiValueQuery[name] || []), value];
  });
  const hasQuery = Object.keys(multiValueQuery).length > 0;
  return {
    resource: '/{proxy+}',
    path: request.path,
    httpMethod: request.method,
    headers: { ...request.headers },
    multiValueHeaders: _.mapValues(request.headers, (value) => [value]),
    queryStringParameters: hasQuery ? _.mapValues(multiValueQuery, (values) => values[values.length - 1]) : null,
    multiValueQueryStringParameters: hasQuery ? multiValueQuery : null,
    pathParameters: { proxy: request.path.replace(/^\//, '') },
    stageVariables: null,
    requestContext: {
      accountId: '000000000000',
      apiId: 'openapi-backend-test',
      httpMethod: request.method,
      path: request.path,
      protocol: 'HTTP/1.1',
      requestId,
      requestTimeEpoch: Date.now(),
      resourcePath: '/{proxy+}',
      stage: 'test',
      identity: { sourceIp: '127.0.0.1', userAgent: request.headers['user-agent'] || null },
    },
    ...encodeLambdaBody(request),
  };
}

export function lambdaEventV2(request: SentRequest, requestId: string) {
  const query = new URLSearchParams(request.query);
  const queryStringParameters: { [name: string]: string } = {};
  query.forEach((value, name) => {
    queryStringParameters[name] = name in queryStringParameters ? `${queryStringParameters[name]},${value}` : value;
  });
  const { cookie, ...headers } = request.headers;
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: request.path,
    rawQueryString: request.query,
    ...(cookie ? { cookies: cookie.split(/;\s*/) } : {}),
    headers,
    ...(Object.keys(queryStringParameters).length ? { queryStringParameters } : {}),
    requestContext: {
      accountId: '000000000000',
      apiId: 'openapi-backend-test',
      domainName: 'localhost',
      http: {
        method: request.method,
        path: request.path,
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: request.headers['user-agent'] || '',
      },
      requestId,
      routeKey: '$default',
      stage: '$default',
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
    },
    ...encodeLambdaBody(request),
  };
}

export function lambdaResponse(result: any, version: 'v1' | 'v2'): AdapterResponse {
  if (version === 'v2' && !(result && typeof result === 'object' && typeof result.statusCode === 'number')) {
    // API Gateway infers the response for payload format 2.0
    return {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: typeof result === 'string' ? result : JSON.stringify(result),
    };
  }
  if (!result || typeof result.statusCode !== 'number') {
    throw new TypeError(
      `The Lambda handler returned ${JSON.stringify(result)?.slice(0, 200)}, which isn't an API Gateway proxy result ` +
        'like { statusCode, headers, body }',
    );
  }
  const headers: { [name: string]: string } = {};
  for (const [name, values] of Object.entries((result.multiValueHeaders || {}) as { [name: string]: unknown[] })) {
    headers[name.toLowerCase()] = values.map(String).join(', ');
  }
  for (const [name, value] of Object.entries((result.headers || {}) as { [name: string]: unknown })) {
    headers[name.toLowerCase()] = String(value);
  }
  if (Array.isArray(result.cookies) && result.cookies.length) {
    headers['set-cookie'] = result.cookies.join(', ');
  }
  if (!headers['content-type']) {
    // API Gateway's default content type
    headers['content-type'] = 'application/json';
  }
  const body =
    result.body === undefined || result.body === null
      ? undefined
      : result.isBase64Encoded
        ? Buffer.from(String(result.body), 'base64')
        : String(result.body);
  return { status: result.statusCode, headers, body };
}
