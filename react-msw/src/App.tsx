import { useEffect, useState, type FormEvent } from 'react';
import { createPet, deletePet, getPets, type NewPet, type Pet } from './api';
import './App.css';

const emoji = { cat: '🐱', dog: '🐶' };

export function App() {
  const [pets, setPets] = useState<Pet[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    getPets()
      .then(setPets)
      .catch((err: Error) => setError(err.message));
  }, []);

  async function addPet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const newPet = { name: data.get('name'), type: data.get('type') } as NewPet;

    try {
      const pet = await createPet(newPet);
      setPets((pets = []) => [...pets, pet]);
      setError(undefined);
      form.reset();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function removePet(pet: Pet) {
    try {
      await deletePet(pet.id);
      setPets((pets = []) => pets.filter(({ id }) => id !== pet.id));
      setError(undefined);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="store">
      <header>
        <h1>Pet Store</h1>
        <p>
          Mocked from <code>openapi.json</code>, no backend needed
        </p>
      </header>

      {error && <p role="alert">{error}</p>}

      {!pets && !error && <p className="hint">Loading pets…</p>}
      {pets?.length === 0 && <p className="hint">No pets yet. Add the first one!</p>}

      <ul aria-label="Pets">
        {pets?.map((pet) => (
          <li key={pet.id}>
            <span className="avatar" aria-hidden="true">
              {emoji[pet.type]}
            </span>
            <span className="name">{pet.name}</span>
            <span className="type">{pet.type}</span>
            <button type="button" aria-label={`Remove ${pet.name}`} onClick={() => removePet(pet)}>
              ×
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={addPet}>
        <input name="name" aria-label="Name" placeholder="Name" autoComplete="off" />
        <select name="type" aria-label="Type">
          <option value="cat">Cat</option>
          <option value="dog">Dog</option>
        </select>
        <button type="submit">Add pet</button>
      </form>
    </main>
  );
}
