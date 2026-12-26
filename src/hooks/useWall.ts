import { useCallback, useEffect, useState } from 'react';
import {
  WallApiError,
  cheerResolution,
  createResolution,
  loadWall,
} from '../lib/api';
import { getSeasonYear } from '../lib/celebrations';
import { readIdList, writeIdList } from '../lib/storage';
import type {
  CreatedResolution,
  ResolutionInput,
  WallSummary,
} from '../lib/types';

const MINE_KEY = 'midnight-lane:mine:v1';
const CHEERED_KEY = 'midnight-lane:cheered:v1';

type WallStatus = 'loading' | 'ready' | 'error' | 'locked';

function describeError(error: unknown): string {
  if (error instanceof WallApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'The wall is taking a little longer than expected. Please try again.';
}

export function useWall() {
  const [wall, setWall] = useState<WallSummary | null>(null);
  const [status, setStatus] = useState<WallStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [myIds, setMyIds] = useState<string[]>(() => readIdList(MINE_KEY));
  const [cheeredIds, setCheeredIds] = useState<string[]>(() => readIdList(CHEERED_KEY));

  useEffect(() => {
    writeIdList(MINE_KEY, myIds);
  }, [myIds]);

  useEffect(() => {
    writeIdList(CHEERED_KEY, cheeredIds);
  }, [cheeredIds]);

  const refresh = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      const summary = await loadWall();
      setWall(summary);
      setStatus('ready');
    } catch (err) {
      if (err instanceof WallApiError && err.status === 401) {
        // The wall is for signed-in members; visitors still browse freely.
        setWall(null);
        setError(null);
        setStatus('locked');
        return;
      }
      setError(describeError(err));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const addResolution = useCallback(async (input: ResolutionInput): Promise<CreatedResolution> => {
    const result = await createResolution(input);

    setWall((previous) => {
      const base: WallSummary =
        previous ?? {
          resolutions: [],
          total: 0,
          totalCheers: 0,
          year: getSeasonYear(),
          storage: result.storage,
        };

      const exists = base.resolutions.some((item) => item.id === result.resolution.id);
      const resolutions = exists ? base.resolutions : [result.resolution, ...base.resolutions];

      return {
        ...base,
        resolutions,
        total: exists ? base.total : base.total + 1,
        storage: base.storage === 'local' || result.storage === 'local' ? 'local' : 'shared',
      };
    });

    setMyIds((previous) =>
      previous.includes(result.resolution.id) ? previous : [...previous, result.resolution.id],
    );

    return result;
  }, []);

  const cheer = useCallback(async (id: string): Promise<CreatedResolution> => {
    const result = await cheerResolution(id);

    setWall((previous) => {
      if (!previous) return previous;
      let change = 0;
      const resolutions = previous.resolutions.map((item) => {
        if (item.id !== id) return item;
        change = result.resolution.cheers - item.cheers;
        return result.resolution;
      });
      return {
        ...previous,
        resolutions,
        totalCheers: Math.max(0, previous.totalCheers + change),
        storage: result.storage === 'local' ? 'local' : previous.storage,
      };
    });

    setCheeredIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
    return result;
  }, []);

  return {
    wall,
    status,
    error,
    refresh,
    addResolution,
    cheer,
    myIds,
    cheeredIds,
  };
}
