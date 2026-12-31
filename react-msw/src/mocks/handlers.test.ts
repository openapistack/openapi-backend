import { HttpResponse } from 'msw/http';
import { expect, test, vi } from 'vitest';
import { mockApi } from './handlers';
import { server } from './node';

test('mocks operations from the examples in openapi.json', async () => {
  const res = await fetch('/api/pets');

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual([
    { id: 1, name: 'Garfield', type: 'cat' },
    { id: 2, name: 'Odie', type: 'dog' },
  ]);
});

test('mocks responses without a body', async () => {
  const res = await fetch('/api/pets/1', { method: 'DELETE' });

  expect(res.status).toBe(204);
  expect(await res.text()).toBe('');
});

test('rejects requests that do not match openapi.json', async () => {
  const res = await fetch('/api/pets', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Snoopy', type: 'beagle' }),
  });

  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ message: 'type must be equal to one of the allowed values' });
});

test('rejects invalid path parameters', async () => {
  const res = await fetch('/api/pets/garfield', { method: 'DELETE' });

  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ message: 'id must be integer' });
});

test('responds with 404 to paths that are not in openapi.json', async () => {
  const res = await fetch('/api/owners');

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ message: 'Not found' });
});

test('handlers get the parsed request', async () => {
  const deletePet = vi.fn(() => new HttpResponse(null, { status: 204 }));
  server.use(mockApi({ deletePet }));

  await fetch('/api/pets/2', { method: 'DELETE' });

  expect(deletePet).toHaveBeenCalledWith(
    expect.objectContaining({
      operation: expect.objectContaining({ operationId: 'deletePet' }),
      request: expect.objectContaining({ params: { id: '2' } }),
    }),
  );
});

test('fails handlers that respond with something openapi.json does not describe', async () => {
  // msw logs the error and responds with 500
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // a pet has a type
  server.use(mockApi({ getPets: () => HttpResponse.json([{ id: 1, name: 'Garfield' }]) }));

  const res = await fetch('/api/pets');

  expect(res.status).toBe(500);
  expect(await res.json()).toMatchObject({
    message: "The mock for getPets doesn't match openapi.json: 0 must have required property 'type'",
  });
});
