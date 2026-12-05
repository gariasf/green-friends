import { File } from 'expo-file-system';
import { useCallback, useRef, useState } from 'react';

import speciesIndex from '@/assets/species-index.json';
import {
  suggestSpecies,
  type Confidence,
  type IdentifyCandidate,
  type IdentifyRelay,
  type SpeciesIndex,
} from '@/src/core/identify';
import { getSpecies, type Species } from '@/src/core/species';
import { RELAY_URL } from '@/src/core/sync';
import { db } from '@/src/db/client';
import { prepare } from '@/src/ui/Photo';
import { APP_TOKEN } from '@/src/ui/appToken';

const IDENTIFY_LONG_EDGE = 1280;

const FAILURE = {
  offline: 'Identify needs a connection.',
  unavailable: "Identify isn't available right now. Try again tomorrow.",
  failed: "Identify didn't work. Try again later.",
};

class IdentifyError extends Error {
  constructor(readonly kind: keyof typeof FAILURE) {
    super(FAILURE[kind]);
  }
}

const relay: IdentifyRelay = {
  async identify(jpeg) {
    let response: Response;
    try {
      response = await fetch(`${RELAY_URL}/identify`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg', 'X-App-Token': APP_TOKEN },
        body: jpeg as Uint8Array<ArrayBuffer>,
      });
    } catch {
      throw new IdentifyError('offline');
    }
    if (response.status === 429) throw new IdentifyError('unavailable');
    if (!response.ok) throw new IdentifyError('failed');
    return (await response.json()) as IdentifyCandidate[];
  },
};

export type IdentifyState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'suggestions'; suggestions: { species: Species; confidence: Confidence }[] }
  | { kind: 'failed'; message: string };

export function useIdentify() {
  const [state, setState] = useState<IdentifyState>({ kind: 'idle' });
  const latest = useRef(0);

  const run = useCallback(async (prepared: string) => {
    const mine = ++latest.current;
    setState({ kind: 'running' });
    let next: IdentifyState;
    try {
      const candidates = await relay.identify(await shrink(prepared));
      const suggestions = suggestSpecies(candidates, speciesIndex as SpeciesIndex).flatMap(
        ({ speciesId, confidence }) => {
          const species = getSpecies(db, speciesId);
          return species ? [{ species, confidence }] : [];
        },
      );
      next = { kind: 'suggestions', suggestions };
    } catch (error) {
      next = {
        kind: 'failed',
        message: error instanceof IdentifyError ? error.message : FAILURE.failed,
      };
    }
    if (mine === latest.current) setState(next);
  }, []);

  const clear = useCallback(() => {
    latest.current += 1;
    setState({ kind: 'idle' });
  }, []);

  return { state, run, clear };
}

async function shrink(prepared: string): Promise<Uint8Array> {
  const file = new File(await prepare(prepared, IDENTIFY_LONG_EDGE));
  try {
    return await file.bytes();
  } finally {
    file.delete();
  }
}
