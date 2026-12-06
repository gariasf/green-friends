import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  archivePlant,
  deletePlant,
  getDisplayName,
  getPlant,
  listArchivedPlants,
  listPlants,
  unarchivePlant,
  updatePlant,
} from '@/src/core/plants';
import { getSpecies, type Species } from '@/src/core/species';
import { db } from '@/src/db/client';
import { useCareSchedule } from '@/src/ui/CareSchedule';
import { alertError, confirmItem, Field, TextButton, useConfirmDiscard } from '@/src/ui/Form';
import { optionalNumber, potSizeProblem } from '@/src/ui/formInput';
import {
  PhotoRow,
  photoFiles,
  photoUri,
  replacePhoto,
  usePhotoPicker,
  useStagedPhoto,
} from '@/src/ui/Photo';
import { scientificBeneath } from '@/src/ui/words';
import { PickedSpecies, SpeciesSearch } from '@/src/ui/SpeciesPicker';
import { colors, group, pressedStyle, space, text } from '@/src/ui/theme';
import { recordUsage, sharing } from '@/src/ui/useSharing';

export default function EditPlantScreen() {
  const { id } = useLocalSearchParams<'/plants/[id]/edit'>();
  const [plant] = useState(() => getPlant(db, id));
  const [displayName] = useState(() => getDisplayName(db, id));
  const [filed] = useState(() =>
    [...listPlants(db), ...listArchivedPlants(db)].find((candidate) => candidate.id === id),
  );
  const staged = useStagedPhoto();
  const photoPicker = usePhotoPicker(staged.stage);
  const [species, setSpecies] = useState<Species | null>(() =>
    plant.speciesId ? getSpecies(db, plant.speciesId) : null,
  );
  const [searching, setSearching] = useState(false);
  const [nickname, setNickname] = useState(plant.nickname ?? '');
  const [potSizeCm, setPotSizeCm] = useState(plant.potSizeCm?.toString() ?? '');
  const [soil, setSoil] = useState(plant.soil ?? '');
  const schedule = useCareSchedule(plant, species);
  const edited =
    (species !== null && species.id !== plant.speciesId) ||
    nickname !== (plant.nickname ?? '') ||
    potSizeCm !== (plant.potSizeCm?.toString() ?? '') ||
    soil !== (plant.soil ?? '') ||
    schedule.changed;
  const changed = edited || staged.picked !== null;
  const leave = useConfirmDiscard(changed, 'Discard your changes?');

  const apply = (): boolean => {
    const problem = potSizeProblem(potSizeCm) ?? schedule.problem;
    if (problem) {
      alertError('Could not save the plant', new Error(problem));
      return false;
    }
    try {
      updatePlant(db, plant.id, {
        speciesId: species?.id,
        nickname,
        potSizeCm: optionalNumber(potSizeCm),
        soil,
        ...schedule.overrides,
      });
      if (edited) recordUsage('plant_changed', { change: 'edit' });
      if (staged.picked) replacePhoto(plant.id, staged.picked);
      void sharing.askOnce();
      return true;
    } catch (error) {
      alertError('Could not save the plant', error);
      return false;
    }
  };
  const save = () => apply() && leave();
  const thenLeave = (act: () => void) => () => {
    if (changed && !apply()) return;
    act();
    leave();
  };

  const remove = () =>
    Alert.alert(
      `Delete ${displayName}?`,
      'Its Care Log and photo go with it. For a plant that died or was given away, Archive keeps them.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            deletePlant(db, photoFiles, plant.id);
            recordUsage('plant_changed', { change: 'delete' });
            leave();
          },
        },
      ],
    );

  return (
    <ScrollView
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Stack.Screen
        options={{
          title: displayName,
          unstable_headerRightItems: () => [
            confirmItem('Save', save, changed ? null : 'Nothing has changed yet.'),
          ],
        }}
      />
      <Text accessibilityRole="header" style={styles.heading}>
        Species
      </Text>
      {searching ? (
        <SpeciesSearch
          onPick={(picked) => {
            setSpecies(picked);
            setSearching(false);
          }}
          fallback={{
            label: species
              ? `Keep ${species.colloquialName}`
              : plant.speciesId
                ? 'Keep its species'
                : 'Keep it without a species',
            line: 'Check the spelling, or search by its scientific name.',
            onPress: () => setSearching(false),
          }}
        />
      ) : species ? (
        <PickedSpecies
          title={species.colloquialName}
          scientific={scientificBeneath(species.colloquialName, species.scientificName)}
          action="Change"
          actionLabel="Change species"
          onAction={() => setSearching(true)}
        />
      ) : plant.speciesId ? (
        <PickedSpecies
          title="Not in the catalog"
          subtitle="Its species came with an Import from a newer catalog."
          action="Change"
          actionLabel="Change species"
          onAction={() => setSearching(true)}
        />
      ) : (
        <PickedSpecies
          title="No species"
          subtitle="This plant carries its own care schedule."
          action="Pick a species"
          onAction={() => setSearching(true)}
        />
      )}

      <Text accessibilityRole="header" style={styles.heading}>
        About this plant
      </Text>
      <PhotoRow
        uri={staged.picked?.prepared ?? photoUri(filed?.photo ?? null)}
        focus={staged.picked?.focus ?? filed?.focus}
        name={nickname || species?.colloquialName || displayName}
        onChoose={photoPicker.choose}
      />
      {photoPicker.framing}
      <Field
        label="Nickname"
        placeholder={species?.colloquialName ?? 'Required without a known species'}
        value={nickname}
        onChangeText={setNickname}
        autoCapitalize="words"
        // iOS would offer contacts' names.
        textContentType="none"
      />
      <Field
        label="Pot size"
        suffix="cm"
        placeholder="Optional"
        value={potSizeCm}
        onChangeText={setPotSizeCm}
        keyboardType="decimal-pad"
      />
      <Field label="Soil" placeholder="Optional" value={soil} onChangeText={setSoil} />

      <Text accessibilityRole="header" style={styles.heading}>
        Care schedule
      </Text>
      {schedule.fields}

      <View style={styles.actions}>
        {plant.archivedAt ? (
          <Action
            label="Unarchive"
            hint="Back in care, due as its Care Log says."
            onPress={thenLeave(() => {
              unarchivePlant(db, plant.id);
              recordUsage('plant_changed', { change: 'unarchive' });
            })}
          />
        ) : (
          <Action
            label="Archive"
            hint="Died or given away: it moves to Archived, its Care Log and photo kept."
            onPress={thenLeave(() => {
              archivePlant(db, plant.id);
              recordUsage('plant_changed', { change: 'archive' });
            })}
          />
        )}
        <TextButton label="Delete plant" destructive onPress={remove} style={styles.centered} />
      </View>
    </ScrollView>
  );
}

function Action({ label, hint, onPress }: { label: string; hint: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      // The hint carries the line beneath: in the label too, VoiceOver would read it twice.
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && pressedStyle.button]}
    >
      <Text style={styles.actionLabel}>{label}</Text>
      <Text lineBreakStrategyIOS="standard" style={[text.subheadline, styles.centeredText]}>
        {hint}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: space.l, gap: space.m, paddingBottom: space.xxxl },
  heading: { ...group.header, marginTop: space.s },
  centered: { alignSelf: 'center' },
  centeredText: { textAlign: 'center' },
  actions: { marginTop: space.xxl, gap: space.xxl },
  action: { alignItems: 'center', gap: space.xs, paddingVertical: space.s },
  actionLabel: { ...text.body, color: colors.tint },
});
