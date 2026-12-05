import { addDatabaseChangeListener } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { msToNextDay } from '@/src/core/dates';

export function useAfterWrites(onWrites: () => void): void {
  useEffect(() => {
    let burst: ReturnType<typeof setTimeout> | undefined;
    const writes = addDatabaseChangeListener(() => {
      clearTimeout(burst);
      burst = setTimeout(onWrites, 50);
    });
    return () => {
      clearTimeout(burst);
      writes.remove();
    };
  }, [onWrites]);
}

export function useAfterWritesOrForeground(onChange: () => void): void {
  useAfterWrites(onChange);
  useEffect(() => {
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') onChange();
    });
    // A second past midnight, so a timer firing a touch early still lands on the new day.
    let midnight: ReturnType<typeof setTimeout>;
    const untilMidnight = () => {
      midnight = setTimeout(
        () => {
          onChange();
          untilMidnight();
        },
        msToNextDay(new Date()) + 1000,
      );
    };
    untilMidnight();
    return () => {
      foreground.remove();
      clearTimeout(midnight);
    };
  }, [onChange]);
}
