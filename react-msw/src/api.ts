import type { NewPet, Pet } from './openapi';

export type { NewPet, Pet };

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) {
    throw new Error(data?.message ?? `Request failed with status ${res.status}`);
  }
  return data;
}

export const getPets = () => request<Pet[]>('GET', '/pets');
export const createPet = (pet: NewPet) => request<Pet>('POST', '/pets', pet);
export const deletePet = (id: number) => request<void>('DELETE', `/pets/${id}`);
