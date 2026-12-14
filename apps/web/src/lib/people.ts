import type { Person } from './types';

/** The grades of everyone who still works here, each once. */
export const gradesOf = (people: Person[]) => [...new Set(people.filter((p) => p.status !== 'DEACTIVATED').flatMap((p) => p.grade ?? []))].sort();
