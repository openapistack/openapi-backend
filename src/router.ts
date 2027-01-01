import * as _ from 'lodash';
import type { OpenAPIV3, OpenAPIV3_1 } from 'openapi-types';
import bath from 'bath-es5';
import * as cookie from 'cookie';
import { parse as parseQuery } from 'qs';
import { PickVersionElement } from './backend';

// alias Document to OpenAPIV3_1.Document
type Document = OpenAPIV3_1.Document | OpenAPIV3.Document;

/**
 * OperationObject
 * @typedef {(OpenAPIV3_1.OperationObject | OpenAPIV3.OperationObject)} OperationObject
 */

/**
 * OAS Operation Object containing the path and method so it can be placed in a flat array of operations
 *
 * @export
 * @interface Operation
 * @extends {OperationObject}
 */
export type Operation<D extends Document = Document> = PickVersionElement<
  D,
  OpenAPIV3.OperationObject,
  OpenAPIV3_1.OperationObject
> & {
  path: string;
  method: string;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export type AnyRequestBody = any;
export type UnknownParams = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface Request {
  method: string;
  path: string;
  headers: {
    [key: string]: string | string[];
  };
  query?:
    | {
        [key: string]: string | string[];
      }
    | string;
  body?: AnyRequestBody;
  params?: {
    [key: string]: string;
  };
}

export interface ParsedRequest<
  RequestBody = AnyRequestBody,
  Params = UnknownParams,
  Query = UnknownParams,
  Headers = UnknownParams,
  Cookies = UnknownParams,
> {
  method: string;
  path: string;
  requestBody: RequestBody;
  params: Params;
  query: Query;
  headers: Headers;
  cookies: Cookies;
  body?: AnyRequestBody;
}

function escapeRegExp(literal: string) {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pathTemplateToPattern(path: string) {
  const pattern = path
    .replace(/\{[^}]+\}/g, '\0')
    .split('\0')
    .map(escapeRegExp)
    .join('[^/]+');
  return `^${pattern}$`;
}

// bath-es5 turns each {param} into a capture group but uses the rest of the template
// as raw regex source, so escape the literal parts (e.g. the '.' in /files/{name}.{ext})
function escapeTemplateLiterals(path: string) {
  return path
    .split(/(\{[^}]+\})/)
    .map((part, i) => (i % 2 === 1 ? part : escapeRegExp(part)))
    .join('');
}

function isArraySchema(schema: unknown) {
  if (!schema || typeof schema !== 'object' || '$ref' in schema) {
    return false;
  }
  const type = (schema as { type?: unknown }).type;
  return type === 'array' || (Array.isArray(type) && type.includes('array'));
}

const UNSAFE_QUERY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isObjectSchema(schema: unknown): schema is { type?: unknown; properties: Record<string, unknown> } {
  if (!schema || typeof schema !== 'object' || '$ref' in schema) {
    return false;
  }
  const { type, properties } = schema as { type?: unknown; properties?: unknown };
  const isObjectType = type === 'object' || (Array.isArray(type) && type.includes('object'));
  return isObjectType && Boolean(properties) && typeof properties === 'object' && !Array.isArray(properties);
}

function isExplodedFormObjectParameter(
  parameter: unknown,
): parameter is { name: string; schema: { type?: unknown; properties: Record<string, unknown> } } {
  if (!parameter || typeof parameter !== 'object' || '$ref' in parameter) {
    return false;
  }
  const param = parameter as OpenAPIV3.ParameterObject | OpenAPIV3_1.ParameterObject;
  if (param.in !== 'query' || (param.content && Object.keys(param.content).length > 0)) {
    return false;
  }
  const style = param.style || 'form';
  const explode = param.explode ?? style === 'form';
  return style === 'form' && explode === true && isObjectSchema(param.schema);
}

/**
 * Groups top-level query keys declared on exploded form object parameters (style: form, explode: true — the OpenAPI
 * default for query parameters) back under their parameter name. Explicit query parameters keep precedence, free-form
 * object schemas without `properties` are left alone, undeclared extra keys on schemas combining `properties` and
 * `additionalProperties` remain ungrouped at top level, and prototype keys are ignored.
 */
function parseExplodedFormObjectQueryParams(query: { [key: string]: unknown }, parameters: unknown[]): void {
  if (!query || typeof query !== 'object') {
    return;
  }

  const explicitParamNames = new Set<string>();
  for (const parameter of parameters) {
    if (!parameter || typeof parameter !== 'object' || '$ref' in parameter) {
      continue;
    }
    const param = parameter as OpenAPIV3.ParameterObject | OpenAPIV3_1.ParameterObject;
    if (param.in === 'query') {
      explicitParamNames.add(param.name);
    }
  }

  const seenParams = new Set<string>();
  const claimedProps = new Set<string>();
  for (const parameter of parameters) {
    if (!parameter || typeof parameter !== 'object' || '$ref' in parameter) {
      continue;
    }
    const param = parameter as OpenAPIV3.ParameterObject | OpenAPIV3_1.ParameterObject;
    if (param.in !== 'query' || seenParams.has(param.name)) {
      continue;
    }
    seenParams.add(param.name);

    if (
      !isExplodedFormObjectParameter(param) ||
      UNSAFE_QUERY_KEYS.has(param.name) ||
      Object.prototype.hasOwnProperty.call(query, param.name)
    ) {
      continue;
    }

    const assembled: { [key: string]: unknown } = {};
    let hasProperty = false;
    for (const propName of Object.keys(param.schema.properties)) {
      if (
        UNSAFE_QUERY_KEYS.has(propName) ||
        explicitParamNames.has(propName) ||
        claimedProps.has(propName) ||
        !Object.prototype.hasOwnProperty.call(query, propName) ||
        query[propName] === undefined
      ) {
        continue;
      }
      assembled[propName] = query[propName];
      claimedProps.add(propName);
      hasProperty = true;
    }

    if (hasProperty) {
      for (const propName of Object.keys(assembled)) {
        delete query[propName];
      }
      query[param.name] = assembled;
    }
  }
}

/**
 * A parameter is identified by its location and name. Header names are case-insensitive
 */
function parameterKey(parameter: unknown) {
  if (!parameter || typeof parameter !== 'object' || '$ref' in parameter) {
    return undefined;
  }
  const { in: location, name } = parameter as { in: string; name: string };
  return `${location}:${location === 'header' ? String(name).toLowerCase() : name}`;
}

/**
 * Merges path item parameters into operation parameters. The operation can override a path item parameter with
 * the same location and name, so those path item parameters are left out
 */
function mergeParameters<P>(operationParameters: P[] = [], pathParameters: P[] = []): P[] {
  const overridden = new Set(operationParameters.map(parameterKey).filter(Boolean));
  return [
    ...operationParameters,
    ...pathParameters.filter((parameter) => {
      const key = parameterKey(parameter);
      return !key || !overridden.has(key);
    }),
  ];
}

/**
 * Class that handles routing
 *
 * @export
 * @class OpenAPIRouter
 */
export class OpenAPIRouter<D extends Document = Document> {
  public definition: D;
  public apiRoot: string;

  private ignoreTrailingSlashes: boolean;

  /**
   * Creates an instance of OpenAPIRouter
   *
   * @param opts - constructor options
   * @param {D} opts.definition - the OpenAPI definition, file path or Document object
   * @param {string} opts.apiRoot - the root URI of the api. all paths are matched relative to apiRoot
   * @memberof OpenAPIRouter
   */
  constructor(opts: { definition: D; apiRoot?: string; ignoreTrailingSlashes?: boolean }) {
    this.definition = opts.definition;
    this.apiRoot = opts.apiRoot || '/';
    this.ignoreTrailingSlashes = opts.ignoreTrailingSlashes ?? true;
  }

  /**
   * Matches a request to an API operation (router)
   *
   * @param {Request} req
   * @param {boolean} [strict] strict mode, throw error if operation is not found
   * @returns {Operation<D>}
   * @memberof OpenAPIRouter
   */
  public matchOperation(req: Request): Operation<D> | undefined;
  public matchOperation(req: Request, strict: boolean): Operation<D>;
  public matchOperation(req: Request, strict?: boolean) {
    // normalize request for matching
    req = this.normalizeRequest(req);

    // if request doesn't match apiRoot at a path-segment boundary, 404
    if (!this.isUnderApiRoot(req.path)) {
      if (strict) {
        throw Error('404-notFound: no route matches request');
      } else {
        return undefined;
      }
    }

    // get relative path
    const normalizedPath = this.normalizePath(req.path);

    // get all operations matching exact path
    const exactPathMatches = this.getOperations().filter(({ path }) => path === normalizedPath);

    // check if there's one with correct method and return if found
    const exactMatch = exactPathMatches.find(({ method }) => method === req.method);
    if (exactMatch) {
      return exactMatch;
    }

    // check with path templates
    const templatePathMatches = this.getOperations().filter(({ path }) => {
      // convert openapi path template to a regex pattern i.e. /{id}/ becomes /[^/]+/
      // escape regex metacharacters in the literal parts so /files/{name}.json does not treat '.' as any-char
      const pathPattern = pathTemplateToPattern(path);
      return Boolean(normalizedPath.match(new RegExp(pathPattern)));
    });

    // if no operations match the path, throw 404
    if (!templatePathMatches.length) {
      if (strict) {
        throw Error('404-notFound: no route matches request');
      } else {
        return undefined;
      }
    }

    // find matching operation
    const match = _.chain(templatePathMatches)
      // order matches by length (specificity)
      .orderBy((op) => op.path.replace(RegExp(/\{.*?\}/g), '').length, 'desc')
      // then check if one of the matched operations matches the method
      .find(({ method }) => method === req.method)
      .value();

    if (!match) {
      if (strict) {
        throw Error('405-methodNotAllowed: this method is not registered for the route');
      } else {
        return undefined;
      }
    }

    return match;
  }

  /**
   * Flattens operations into a simple array of Operation objects easy to work with
   *
   * @returns {Operation<D>[]}
   * @memberof OpenAPIRouter
   */
  public getOperations(): Operation<D>[] {
    const paths = this.definition?.paths || {};
    return _.chain(paths)
      .entries()
      .flatMap(([path, pathBaseObject]) => {
        const methods = _.pick(pathBaseObject, ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
        return _.entries(methods).map(([method, operation]) => {
          const op = operation as Operation<D>;
          return {
            ...op,
            path,
            method,
            // append the path base object's parameters the operation doesn't override
            parameters: mergeParameters(
              op.parameters as PickVersionElement<D, OpenAPIV3.ParameterObject, OpenAPIV3_1.ParameterObject>[],
              pathBaseObject?.parameters as PickVersionElement<
                D,
                OpenAPIV3.ParameterObject,
                OpenAPIV3_1.ParameterObject
              >[],
            ),
            // operation-specific security requirement override global requirements
            security: op.security || this.definition.security || [],
          };
        });
      })
      .value();
  }

  /**
   * Gets a single operation based on operationId
   *
   * @param {string} operationId
   * @returns {Operation<D>}
   * @memberof OpenAPIRouter
   */
  public getOperation(operationId: string): Operation<D> | undefined {
    return this.getOperations().find((op) => op.operationId === operationId);
  }

  /**
   * Normalises request:
   * - http method to lowercase
   * - remove path leading slash
   * - remove path query string
   *
   * @export
   * @param {Request} req
   * @returns {Request}
   */
  public normalizeRequest(req: Request): Request {
    let path = req.path?.trim() || '';

    // add leading prefix to path
    if (!path.startsWith('/')) {
      path = `/${path}`;
    }

    // remove query string from path
    path = path.split('?')[0];

    // normalize method to lowercase
    const method = req.method.trim().toLowerCase();

    return { ...req, path, method };
  }

  /**
   * Normalises path for matching: strips apiRoot prefix from the path
   *
   * Also depending on configuration, will remove trailing slashes
   *
   * @export
   * @param {string} path
   * @returns {string}
   */
  public normalizePath(pathInput: string) {
    let path = pathInput.trim();

    // strip apiRoot from path on a segment boundary. Do not use a RegExp: apiRoot '/'
    // used to compile /^\/\/?/ which collapsed '//pets' onto '/pets'.
    if (this.apiRoot !== '/') {
      const root = this.apiRoot.replace(/\/$/, '');
      if (path === root) {
        path = '/';
      } else if (path.startsWith(`${root}/`)) {
        path = path.slice(root.length) || '/';
      }
    }

    // remove trailing slashes from path if ignoreTrailingSlashes = true
    while (this.ignoreTrailingSlashes && path.length > 1 && path.endsWith('/')) {
      path = path.substr(0, path.length - 1);
    }

    return path;
  }

  /**
   * True when path is the apiRoot itself or a child of it (segment boundary).
   * `/apiadmin` is not under apiRoot `/api`.
   */
  private isUnderApiRoot(path: string) {
    if (this.apiRoot === '/') {
      return path.startsWith('/');
    }
    const root = this.apiRoot.replace(/\/$/, '');
    return path === root || path.startsWith(`${root}/`);
  }

  /**
   * Parses the raw query parameters of a request, before any per-parameter decoding
   * - from req.query if given as an object or a string
   * - otherwise from the query string in req.path
   *
   * @export
   * @param {Request} req
   * @returns {{ [key: string]: unknown }}
   */
  public parseRequestQuery(req: Request): { [key: string]: unknown } {
    if (typeof req.query === 'object') {
      return _.cloneDeep(req.query);
    }
    let queryString: string | undefined;
    if (typeof req.query === 'string') {
      queryString = req.query.replace(/^\?/, '');
    } else {
      const queryIndex = req.path.indexOf('?');
      queryString = queryIndex === -1 ? undefined : req.path.slice(queryIndex + 1);
    }
    return parseQuery(queryString);
  }

  /**
   * Parses and normalizes a request
   * - parse json body
   * - parse query string
   * - parse cookies from headers
   * - parse path params based on uri template
   *
   * @export
   * @param {Request} req
   * @param {Operation<D>} [operation]
   * @param {string} [patbh]
   * @returns {ParsedRequest}
   */
  public parseRequest(req: Request, operation?: Operation<D>): ParsedRequest {
    let requestBody = req.body;
    if (req.body && typeof req.body !== 'object') {
      try {
        // attempt to parse json
        requestBody = JSON.parse(req.body.toString());
      } catch {
        // suppress json parsing errors
        // we will emit error if validation requires it later
      }
    }

    // header keys are converted to lowercase, so Content-Type becomes content-type
    const headers = _.mapKeys(req.headers, (val, header) => header.toLowerCase());

    // parse cookie from headers
    const cookieHeader = headers['cookie'];
    const cookies = cookie.parse(_.flatten([cookieHeader]).join('; '));

    // parse query
    const query = this.parseRequestQuery(req);

    // normalize
    req = this.normalizeRequest(req);

    let params: { [key: string]: string | string[] } = {};
    if (operation) {
      // get relative path
      const normalizedPath = this.normalizePath(req.path);

      // parse path params if path is given
      const pathParams = bath(escapeTemplateLiterals(operation.path));
      params = pathParams.params(normalizedPath) || {};
      // parse query parameters with specified style for parameter
      for (const queryParam in query) {
        if (query[queryParam]) {
          const parameter = operation.parameters?.find(
            (param) => !('$ref' in param) && param?.in === 'query' && param?.name === queryParam,
          ) as PickVersionElement<D, OpenAPIV3.ParameterObject, OpenAPIV3_1.ParameterObject>;

          if (parameter) {
            if (parameter.content && parameter.content['application/json']) {
              const rawValue = query[queryParam];
              if (typeof rawValue === 'string') {
                try {
                  query[queryParam] = JSON.parse(rawValue);
                } catch {
                  // suppress json parsing errors and leave the raw value in place
                  // validation reports malformed json as a parse error
                }
              }
            } else if (parameter.explode === false) {
              // Handle parameter parsing for non-exploded arrays
              const rawValue = query[queryParam];
              if (Array.isArray(rawValue) && rawValue.length > 1) {
                // param has already been decoded (type coercion flow)
                continue;
              }
              const value = Array.isArray(rawValue) ? rawValue[0] : rawValue;
              if (typeof value !== 'string') {
                continue;
              }
              let decoded = value.replace(/%2C/g, ',');
              if (parameter.style === 'spaceDelimited') {
                decoded = decoded.replace(/ /g, ',').replace(/%20/g, ',');
              }
              if (parameter.style === 'pipeDelimited') {
                decoded = decoded.replace(/\|/g, ',').replace(/%7C/g, ',');
              }
              query[queryParam] = decoded.split(',');
            }
          }
        }
      }

      // group exploded form object query parameters (style: form, explode: true) under their parameter name
      if (operation.parameters?.length) {
        parseExplodedFormObjectQueryParams(query, operation.parameters);
      }

      // parse path and header parameters with an array schema (style: simple, values separated by commas)
      // operation parameters come before path item parameters, so the first definition of a parameter wins
      const seen = new Set<string>();
      for (const parameter of operation.parameters || []) {
        if ('$ref' in parameter || (parameter.in !== 'path' && parameter.in !== 'header')) {
          continue;
        }
        const name = parameter.in === 'header' ? parameter.name.toLowerCase() : parameter.name;
        const key = `${parameter.in}:${name}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        if ((parameter.style && parameter.style !== 'simple') || !isArraySchema(parameter.schema)) {
          continue;
        }
        if (parameter.in === 'path') {
          const value = params[name];
          if (typeof value === 'string') {
            params[name] = value.split(',');
          }
        } else {
          const value = headers[name];
          if (typeof value === 'string' || Array.isArray(value)) {
            headers[name] = _.flatten([value])
              .join(',')
              .split(',')
              .map((item) => item.trim());
          }
        }
      }
    }

    return {
      ...req,
      params,
      headers,
      query,
      cookies,
      requestBody,
    };
  }
}
