import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import speciesIndex from '@/assets/species-index.json';
import { otherNames, searchSpecies, type OtherNames, type Species } from '@/src/core/species';
import { db } from '@/src/db/client';
import { EmptyState } from '@/src/ui/EmptyState';
import { Field, TextButton } from '@/src/ui/Form';
import { scientificBeneath } from '@/src/ui/words';
import {
  accessibilitySize,
  colors,
  font,
  group,
  pressedStyle,
  radius,
  space,
  text,
} from '@/src/ui/theme';

let others: OtherNames | undefined;

function indexNames(): OtherNames {
  return (others ??= otherNames(speciesIndex.names));
}

export function SpeciesSearch({
  onPick,
  fallback,
}: {
  onPick: (species: Species) => void;
  fallback: { label: string; line: string; onPress: () => void };
}) {
  const [query, setQuery] = useState('');
  const matches = useMemo(() => searchSpecies(db, query, indexNames()), [query]);
  return (
    <>
      <Field
        placeholder="Search by name, e.g. monstera"
        accessibilityLabel="Search species"
        value={query}
        onChangeText={setQuery}
        autoFocus
        autoCorrect={false}
        clearButtonMode="while-editing"
        returnKeyType="search"
      />
      {matches.map((match, index) => {
        const scientific = scientificBeneath(match.colloquialName, match.scientificName);
        return (
          <Pressable
            key={match.id}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.match,
              index > 0 && group.divider,
              pressed && pressedStyle.row,
            ]}
            onPress={() => onPick(match)}
          >
            <Text style={text.body}>{match.colloquialName}</Text>
            {scientific && <Text style={styles.scientific}>{scientific}</Text>}
          </Pressable>
        );
      })}
      {query.trim() !== '' && matches.length === 0 ? (
        <EmptyState
          symbol="search"
          title="Not in the catalog"
          line={fallback.line}
          action={{ label: fallback.label, onPress: fallback.onPress }}
        />
      ) : (
        <TextButton label={fallback.label} onPress={fallback.onPress} />
      )}
    </>
  );
}

export function PickedSpecies({
  title,
  scientific,
  subtitle,
  action,
  actionLabel,
  onAction,
}: {
  title: string;
  scientific?: string | null;
  subtitle?: string;
  action: string;
  actionLabel?: string;
  onAction: () => void;
}) {
  const stacked = accessibilitySize(useWindowDimensions().fontScale);
  return (
    <View style={[styles.picked, stacked && styles.pickedStacked]}>
      <View style={!stacked && styles.grow}>
        <Text style={text.body}>{title}</Text>
        {scientific && <Text style={styles.scientific}>{scientific}</Text>}
        {subtitle && (
          <Text lineBreakStrategyIOS="standard" style={text.subheadline}>
            {subtitle}
          </Text>
        )}
      </View>
      <TextButton label={action} accessibilityLabel={actionLabel} onPress={onAction} />
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  scientific: { ...text.subheadline, ...font.italic },
  match: { minHeight: 44, justifyContent: 'center', paddingVertical: space.s },
  picked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    padding: space.m,
    borderRadius: radius.surface,
    borderCurve: 'continuous',
    // Not tintSoft: the tinted action reads only 2.46:1 on Ecru.
    backgroundColor: colors.surface,
  },
  pickedStacked: { flexDirection: 'column', alignItems: 'flex-start' },
});
