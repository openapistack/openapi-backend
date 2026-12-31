import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse } from 'msw/http';
import { expect, test, vi } from 'vitest';
import { App } from './App';
import { mockApi } from './mocks/handlers';
import { server } from './mocks/node';

test('lists the pets from the example in openapi.json', async () => {
  render(<App />);

  expect(await screen.findByText('Garfield')).toBeVisible();
  expect(screen.getByText('Odie')).toBeVisible();
});

test('adds a pet', async () => {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByText('Garfield');

  await user.type(screen.getByLabelText('Name'), 'Nermal');
  await user.selectOptions(screen.getByLabelText('Type'), 'Cat');
  await user.click(screen.getByRole('button', { name: 'Add pet' }));

  expect(await screen.findByText('Nermal')).toBeVisible();
  expect(screen.getByLabelText('Name')).toHaveValue('');
});

test('shows why the API rejected a pet', async () => {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByText('Garfield');

  // openapi.json says a pet's name has at least one character
  await user.click(screen.getByRole('button', { name: 'Add pet' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('name must NOT have fewer than 1 characters');
});

test('removes a pet', async () => {
  const user = userEvent.setup();
  render(<App />);

  await user.click(await screen.findByRole('button', { name: 'Remove Odie' }));

  await expect.poll(() => screen.queryByText('Odie')).not.toBeInTheDocument();
  expect(screen.getByText('Garfield')).toBeVisible();
});

test('shows a hint when there are no pets', async () => {
  // replace the mock for one operation in this test
  const getPets = vi.fn(() => HttpResponse.json([]));
  server.use(mockApi({ getPets }));

  render(<App />);

  expect(await screen.findByText('No pets yet. Add the first one!')).toBeVisible();
  expect(getPets).toHaveBeenCalledOnce();
});

test('sends the new pet to the API', async () => {
  const createPet = vi.fn(() => HttpResponse.json({ id: 3, name: 'Nermal', type: 'cat' }, { status: 201 }));
  server.use(mockApi({ createPet }));

  const user = userEvent.setup();
  render(<App />);
  await screen.findByText('Garfield');

  await user.type(screen.getByLabelText('Name'), 'Nermal');
  await user.click(screen.getByRole('button', { name: 'Add pet' }));
  await screen.findByText('Nermal');

  // the first argument is the openapi-backend context, with the parsed and validated request
  expect(createPet).toHaveBeenCalledWith(
    expect.objectContaining({
      request: expect.objectContaining({ requestBody: { name: 'Nermal', type: 'cat' } }),
    }),
  );
});

test('shows an error when the API fails', async () => {
  server.use(
    mockApi({
      getPets: () => HttpResponse.json({ message: 'The pets are asleep' }, { status: 503 }),
    }),
  );

  render(<App />);

  expect(await screen.findByRole('alert')).toHaveTextContent('The pets are asleep');
});
