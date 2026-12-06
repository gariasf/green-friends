import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { deleteCareEvent } from '@/src/core/careLog';
import { db } from '@/src/db/client';
import { TextButton } from '@/src/ui/Form';
import { useToastMotion } from '@/src/ui/motion';
import { colors, font, radius, space, text } from '@/src/ui/theme';
import { recordUsage } from '@/src/ui/useSharing';

const UNDO_MS = 4000;

type Undo = { message: string; eventIds: string[] };

// `toast` goes after the screen's ScrollView, never inside it.
export function useUndoToast(onUndone?: () => void) {
  const [undo, setUndo] = useState<Undo | null>(null);
  const screenReader = useScreenReader();
  // Today stays mounted behind other tabs, so an offer ends when its screen is left, not hours on.
  useFocusEffect(useCallback(() => () => setUndo(null), []));

  useEffect(() => {
    if (undo) AccessibilityInfo.announceForAccessibility(`${undo.message}. Undo available.`);
  }, [undo]);

  useEffect(() => {
    if (!undo || screenReader) return;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo, screenReader]);

  const revert = ({ eventIds }: Undo) => {
    for (const id of eventIds) {
      recordUsage('care_changed', { type: deleteCareEvent(db, id).type, change: 'undo' });
    }
    onUndone?.();
    setUndo(null);
  };

  return {
    offer: (message: string, eventIds: string[]) => setUndo({ message, eventIds }),
    toast: undo && <UndoToast message={undo.message} onUndo={() => revert(undo)} />,
  };
}

function useScreenReader(): boolean {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isScreenReaderEnabled().then(setRunning);
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setRunning);
    return () => subscription.remove();
  }, []);
  return running;
}

function UndoToast({ message, onUndo }: { message: string; onUndo: () => void }) {
  const insets = useSafeAreaInsets();
  const { entering, exiting } = useToastMotion();
  return (
    <Animated.View
      entering={entering}
      exiting={exiting}
      style={[styles.toast, { bottom: insets.bottom + space.m }]}
    >
      <Text style={styles.toastText}>{message}</Text>
      <TextButton label="Undo" onPress={onUndo} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: space.l,
    right: space.l,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingVertical: space.m,
    paddingHorizontal: space.l,
    borderRadius: radius.inner,
    backgroundColor: colors.floating,
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  toastText: { ...text.subheadline, ...font.semibold, flex: 1, color: colors.label },
});
