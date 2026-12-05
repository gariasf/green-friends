import { useSegments, type ErrorBoundaryProps } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { TextButton } from '@/src/ui/Form';
import { Icon, type IconName } from '@/src/ui/Icon';
import { colors, space, text, TITLE2_MAX_SCALE } from '@/src/ui/theme';
import { recordCrash } from '@/src/ui/useSharing';

export function EmptyState({
  symbol,
  title,
  line,
  action,
}: {
  symbol: IconName;
  title: string;
  line?: string;
  action?: { label: string; onPress: () => void };
}) {
  return (
    <View style={styles.empty}>
      <Icon name={symbol} size={44} color={colors.tint} />
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={TITLE2_MAX_SCALE}
        style={styles.title}
      >
        {title}
      </Text>
      {line ? (
        <Text lineBreakStrategyIOS="standard" style={styles.line}>
          {line}
        </Text>
      ) : null}
      {action && <TextButton label={action.label} onPress={action.onPress} style={styles.action} />}
    </View>
  );
}

export function ScreenFailure({ error, retry }: ErrorBoundaryProps) {
  // As first rendered: a screen that fails as it opens is a navigation ahead of useSharing's route.
  const [segments] = useState(useSegments());
  useEffect(() => recordCrash('render', error, segments), [error, segments]);
  return (
    <View style={styles.failure}>
      <EmptyState
        symbol="symptom"
        title="Green Friends hit a problem"
        line={error.message}
        action={{ label: 'Try again', onPress: () => void retry() }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // flexGrow, not flex: a sheet sized to its content would give flex: 1 no height.
  failure: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: space.s, padding: space.xxxl },
  title: { ...text.title2, textAlign: 'center' },
  line: { ...text.subheadline, textAlign: 'center' },
  action: { marginTop: space.s },
});
