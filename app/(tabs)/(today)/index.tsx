import { Button, Host, Menu, RNHostView, Section } from '@expo/ui/swift-ui';
import { accessibilityLabel } from '@expo/ui/swift-ui/modifiers';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, LayoutAnimationConfig } from 'react-native-reanimated';

import { dueCare, evaluateCare, needsAttention, nextCare, type PlantCare } from '@/src/core/care';
import { logCareEvent } from '@/src/core/careLog';
import { localDay, localNoon } from '@/src/core/dates';
import type { CareType } from '@/src/core/plants';
import { db } from '@/src/db/client';
import { CARE_COPY, CareSymbol } from '@/src/ui/CareEvent';
import { EmptyState } from '@/src/ui/EmptyState';
import { TextButton } from '@/src/ui/Form';
import { Icon } from '@/src/ui/Icon';
import { taskHaptic, TICK_MS, TickMark, tickHaptic, useListMotion } from '@/src/ui/motion';
import { PlantPhoto, photoUri } from '@/src/ui/Photo';
import {
  colors,
  font,
  group,
  pressedStyle,
  radius,
  space,
  target,
  text,
  useRaised,
} from '@/src/ui/theme';
import { useUndoToast } from '@/src/ui/UndoToast';
import { useAfterWritesOrForeground } from '@/src/ui/useAfterWrites';
import { recordCareLogged, sharing } from '@/src/ui/useSharing';
import {
  nextCareLine,
  nextCareWhen,
  notDryYetLine,
  plantsNeedYou,
  plural,
  scientificBeneath,
} from '@/src/ui/words';

export default function TodayScreen() {
  const [{ today, plants }, refresh] = usePlantCare();
  const undo = useUndoToast(refresh);

  const log = (plant: PlantCare, types: CareType[]) => {
    const eventIds = types.map((type) => logCareEvent(db, { plantId: plant.id, type }).id);
    for (const type of types) recordCareLogged(type, plant.care, 'today');
    refresh();
    undo.offer(
      types.length === 1
        ? `${CARE_COPY[types[0]].done} ${plant.displayName}`
        : `Logged everything for ${plant.displayName}`,
      eventIds,
    );
    void sharing.askOnce();
  };

  const notDry = (plant: PlantCare) => {
    const event = logCareEvent(db, { plantId: plant.id, type: 'soilCheck' });
    recordCareLogged('soilCheck', plant.care, 'today');
    tickHaptic();
    const water = evaluateCare(db, today).find((after) => after.id === plant.id)?.care.water;
    refresh();
    undo.offer(notDryYetLine(plant.displayName, water, today), [event.id]);
    void sharing.askOnce();
  };

  const needingAttention = plants.filter(needsAttention);
  const rest = plants.filter((plant) => !needsAttention(plant));
  const date = localNoon(today).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  // The ScrollView comes first: only then the large title collapses and the tab's tap scrolls up.
  return (
    <>
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        <Text style={styles.dateLine}>
          {needingAttention.length > 0
            ? `${date} · ${plantsNeedYou(needingAttention.length)}`
            : date}
        </Text>
        <LayoutAnimationConfig skipEntering>
          {needingAttention.map((plant, index) => (
            <CareCard
              key={plant.id}
              plant={plant}
              onLog={log}
              onNotDry={notDry}
              hero={index === 0}
            />
          ))}
          {needingAttention.length === 0 && plants.length > 0 && (
            <Animated.View entering={FadeIn}>
              <EmptyState symbol="allDone" title="All caught up" />
            </Animated.View>
          )}
          {plants.length === 0 && (
            <Animated.View entering={FadeIn}>
              <EmptyState
                symbol="leaf"
                title="No plants in care"
                line="Add one, and Today shows when it needs you."
                action={{ label: 'Add a plant', onPress: () => router.push('/plants/new') }}
              />
            </Animated.View>
          )}
          {rest.length > 0 && <RestOfGarden plants={rest} today={today} />}
        </LayoutAnimationConfig>
      </ScrollView>
      {undo.toast}
    </>
  );
}

function usePlantCare() {
  const [care, setCare] = useState(evaluateToday);
  const refresh = useCallback(() => setCare(evaluateToday()), []);
  useAfterWritesOrForeground(refresh);
  return [care, refresh] as const;
}

function evaluateToday() {
  const today = localDay(new Date());
  return { today, plants: evaluateCare(db, today) };
}

function openPlant(plant: PlantCare) {
  router.push({ pathname: '/plants/[id]', params: { id: plant.id } });
}

const MORE = [
  { id: 'log', title: 'Log care…', image: 'calendar' },
  { id: 'notDry', title: CARE_COPY.soilCheck.label, image: 'drop.halffull' },
  { id: 'note', title: 'Add note', image: 'note.text' },
  { id: 'edit', title: 'Edit plant', image: 'pencil' },
] as const;

function openPicked({ id }: PlantCare, action: string) {
  switch (action) {
    case 'log':
      return router.push({ pathname: '/plants/[id]/log', params: { id, from: 'today' } });
    case 'note':
      return router.push({
        pathname: '/plants/[id]/log',
        params: { id, type: 'note', from: 'today' },
      });
    case 'edit':
      return router.push({ pathname: '/plants/[id]/edit', params: { id } });
  }
}

function CareCard({
  plant,
  onLog,
  onNotDry,
  hero,
}: {
  plant: PlantCare;
  onLog: (plant: PlantCare, types: CareType[]) => void;
  onNotDry: (plant: PlantCare) => void;
  hero: boolean;
}) {
  const due = dueCare(plant);
  const waterDue = due.some((care) => care.type === 'water');
  const [ticked, setTicked] = useState<CareType[]>([]);
  const raised = useRaised();
  const scientific = scientificBeneath(plant.displayName, plant.scientificName);
  const { layout, entering, exiting } = useListMotion();

  const tick = (types: CareType[]) => {
    const fresh = types.filter((type) => !ticked.includes(type));
    if (fresh.length === 0) return;
    setTicked([...ticked, ...fresh]);
    if (fresh.length > 1) taskHaptic();
    else tickHaptic();
    setTimeout(() => {
      onLog(plant, fresh);
      setTicked((current) => current.filter((type) => !fresh.includes(type)));
    }, TICK_MS);
  };

  const surface = hero ? raised : styles.outlined;
  // VoiceOver reads SwiftUI's Menu as the button, so the label goes on it.
  const more = (
    <Host matchContents ignoreSafeArea="all">
      <Menu
        label={
          <RNHostView matchContents>
            <View style={target.icon}>
              <Icon name="more" size={18} color={colors.tertiaryLabel} />
            </View>
          </RNHostView>
        }
        modifiers={[accessibilityLabel(`More for ${plant.displayName}`)]}
      >
        <Section title={plant.displayName}>
          {MORE.filter(({ id }) => id !== 'notDry' || waterDue).map(({ id, title, image }) => (
            <Button
              key={id}
              label={title}
              systemImage={image}
              onPress={() => (id === 'notDry' ? onNotDry(plant) : openPicked(plant, id))}
            />
          ))}
        </Section>
      </Menu>
    </Host>
  );
  const circle = (type: CareType) => {
    const done = ticked.includes(type);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${CARE_COPY[type].label} ${plant.displayName}`}
        accessibilityHint="Logs it as done today"
        accessibilityState={{ checked: done, disabled: done }}
        disabled={done}
        hitSlop={8}
        onPress={() => tick([type])}
      >
        {({ pressed }) => (
          <TickMark
            done={done || pressed}
            size={30}
            circle={<Icon name="circle" size={30} color={colors.tertiaryLabel} />}
            check={<Icon name="checkCircle" size={30} color={colors.tint} />}
          />
        )}
      </Pressable>
    );
  };
  if (due.length === 1) {
    const [{ type, daysOverdue }] = due;
    const overdue = daysOverdue > 0;
    return (
      <Animated.View
        layout={layout}
        entering={entering}
        exiting={exiting}
        style={[styles.card, surface, styles.folded]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Opens the plant"
          onPress={() => openPlant(plant)}
          style={({ pressed }) => [styles.identity, pressed && pressedStyle.button]}
        >
          <PlantPhoto
            uri={photoUri(plant.photo)}
            focus={plant.focus}
            size={52}
            name={plant.displayName}
          />
          <View style={styles.grow}>
            <Text style={text.headline}>{plant.displayName}</Text>
            <View style={styles.foldLine}>
              <CareSymbol type={type} size={14} />
              <Text style={[styles.status, overdue ? styles.overdue : styles.dueToday]}>
                {CARE_COPY[type].label} ·{' '}
                {overdue ? `${plural(daysOverdue, 'day')} overdue` : 'due today'}
              </Text>
            </View>
          </View>
        </Pressable>
        {more}
        {circle(type)}
      </Animated.View>
    );
  }

  return (
    <Animated.View
      layout={layout}
      entering={entering}
      exiting={exiting}
      style={[styles.card, surface]}
    >
      <View style={styles.cardHead}>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Opens the plant"
          onPress={() => openPlant(plant)}
          style={({ pressed }) => [styles.identity, pressed && pressedStyle.button]}
        >
          <PlantPhoto
            uri={photoUri(plant.photo)}
            focus={plant.focus}
            size={52}
            name={plant.displayName}
          />
          <View style={styles.grow}>
            <Text style={text.headline}>{plant.displayName}</Text>
            {scientific && <Text style={styles.scientific}>{scientific}</Text>}
          </View>
        </Pressable>
        {more}
      </View>
      {due.map(({ type, daysOverdue }) => {
        const overdue = daysOverdue > 0;
        return (
          <Animated.View
            key={type}
            layout={layout}
            entering={entering}
            exiting={exiting}
            style={[styles.row, group.divider]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Opens the plant"
              onPress={() => openPlant(plant)}
              style={({ pressed }) => [styles.rowBody, pressed && pressedStyle.button]}
            >
              <CareSymbol type={type} size={20} />
              <View style={styles.grow}>
                <Text style={styles.rowLabel}>{CARE_COPY[type].label}</Text>
                <Text style={[styles.status, overdue ? styles.overdue : styles.dueToday]}>
                  {overdue ? `${plural(daysOverdue, 'day')} overdue` : 'Due today'}
                </Text>
              </View>
            </Pressable>
            {circle(type)}
          </Animated.View>
        );
      })}
      {due.length > 1 && (
        <Animated.View layout={layout} exiting={exiting} style={[styles.cardFoot, group.divider]}>
          <TextButton
            label="Log all"
            accessibilityLabel={`Log all due care for ${plant.displayName}`}
            onPress={() => tick(due.map((item) => item.type))}
          />
        </Animated.View>
      )}
    </Animated.View>
  );
}

function RestOfGarden({ plants, today }: { plants: PlantCare[]; today: string }) {
  const { layout } = useListMotion();
  const window = useWindowDimensions();
  const width = peekWidth(window.width - space.l, 92 * window.fontScale, space.m, plants.length);
  return (
    <Animated.View layout={layout}>
      <Text accessibilityRole="header" style={[group.section, styles.restHeading]}>
        Everything else
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.restStrip}
      >
        {plants.map((plant) => {
          const coming = nextCare(plant, today);
          const next = nextCareLine(coming);
          return (
            <Pressable
              key={plant.id}
              accessibilityRole="button"
              accessibilityLabel={`${plant.displayName}, ${next}`}
              onPress={() => openPlant(plant)}
              style={({ pressed }) => [styles.restPlant, { width }, pressed && pressedStyle.button]}
            >
              <PlantPhoto
                uri={photoUri(plant.photo)}
                focus={plant.focus}
                size={64}
                name={plant.displayName}
              />
              <Text style={styles.restName} numberOfLines={2}>
                {plant.displayName}
              </Text>
              {coming && !(coming.paused && coming.type === 'water') ? (
                <View style={styles.restNext}>
                  <CareSymbol type={coming.type} size={14} />
                  <Text style={text.footnote}>{nextCareWhen(coming)}</Text>
                </View>
              ) : (
                <Text style={text.footnote}>{next}</Text>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </Animated.View>
  );
}

function peekWidth(room: number, least: number, gap: number, count: number): number {
  for (let shown = Math.floor((room + gap) / (least + gap)); shown > 0; shown--) {
    const width = (room - shown * gap) / (shown + 0.5);
    if (width >= least) return count > shown ? width : least;
  }
  return least;
}

const styles = StyleSheet.create({
  content: { paddingBottom: space.xxxl },
  dateLine: { ...text.subheadline, marginHorizontal: space.l },
  grow: { flex: 1 },
  card: {
    marginHorizontal: space.l,
    marginTop: space.m,
    borderRadius: radius.surface,
    borderCurve: 'continuous',
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', paddingRight: space.s },
  identity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    padding: space.m,
    paddingLeft: space.l,
  },
  scientific: { ...text.footnote, ...font.italic },
  outlined: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.outline,
  },
  folded: { flexDirection: 'row', alignItems: 'center', paddingRight: space.l },
  foldLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    marginLeft: space.l,
    paddingRight: space.l,
  },
  rowBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingVertical: space.m,
  },
  rowLabel: { ...text.subheadline, ...font.semibold, color: colors.label },
  status: { ...text.footnote, ...font.semibold },
  overdue: { color: colors.caution },
  dueToday: { color: colors.dueToday },
  cardFoot: {
    alignItems: 'flex-end',
    marginLeft: space.l,
    paddingRight: space.l,
    paddingVertical: space.m,
  },
  restHeading: { marginTop: space.xxl, marginBottom: space.s, marginHorizontal: space.l },
  restStrip: { gap: space.m, paddingHorizontal: space.l, paddingVertical: space.s },
  restPlant: { gap: space.xs },
  restName: { ...text.footnote, ...font.semibold, color: colors.label },
  restNext: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
