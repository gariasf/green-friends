import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { plantSeasonOn } from '@/src/core/care';
import { localDay } from '@/src/core/dates';
import { CARE_TYPES, hasOverride, type CareSchedule, type CareType } from '@/src/core/plants';
import { db } from '@/src/db/client';
import { CARE_COPY, CareSymbol } from '@/src/ui/CareEvent';
import { Field, Segmented } from '@/src/ui/Form';
import {
  intervals,
  optionalNumber,
  scheduleProblem,
  startingSchedule,
  wholeNumber,
  type CareTypeForm,
} from '@/src/ui/formInput';
import { Icon } from '@/src/ui/Icon';
import { colors, font, pressedStyle, space, text } from '@/src/ui/theme';
import { defaultScheduleLine, isAllYear, PAUSED, plural } from '@/src/ui/words';

export function useCareSchedule(plant: CareSchedule, defaults: CareSchedule | null) {
  const [form, setForm] = useState(() => startingSchedule(plant));
  const [allYear] = useState(() => isAllYear(plantSeasonOn(db, null, localDay(new Date()))));
  const override = (type: CareType, interval: string) =>
    form[type].own ? optionalNumber(interval) : null;
  const overrides = {
    wateringGrowingDays: override('water', form.water.growing),
    wateringDormantDays: override('water', form.water.dormant),
    fertilizingGrowingDays: override('fertilize', form.fertilize.growing),
    fertilizingDormantDays: override('fertilize', form.fertilize.dormant),
    repottingMonths: override('repot', form.repot.growing),
  } satisfies CareSchedule;

  return {
    fields: CARE_TYPES.map((type) => (
      <CareTypeSchedule
        key={type}
        type={type}
        value={form[type]}
        defaults={defaults}
        allYear={allYear}
        onChange={(value) =>
          setForm((current) => ({
            ...current,
            [type]:
              value.own === current[type].own
                ? value
                : {
                    own: value.own,
                    ...intervals(type, hasOverride(plant, type) ? plant : defaults),
                  },
          }))
        }
      />
    )),
    overrides,
    changed: (Object.keys(overrides) as (keyof CareSchedule)[]).some(
      (column) => !Object.is(overrides[column], plant[column]),
    ),
    problem: scheduleProblem(form, defaults ? 'Species schedule' : 'None'),
  };
}

function CareTypeSchedule({
  type,
  value,
  defaults,
  allYear,
  onChange,
}: {
  type: CareType;
  value: CareTypeForm;
  defaults: CareSchedule | null;
  allYear: boolean;
  onChange: (value: CareTypeForm) => void;
}) {
  const { label } = CARE_COPY[type];
  const [dormantOpen, setDormantOpen] = useState(false);
  return (
    <View style={styles.careType}>
      <View style={styles.careTypeHead}>
        <CareSymbol type={type} size={18} />
        <Text accessibilityRole="header" style={styles.careTypeLabel}>
          {label}
        </Text>
      </View>
      <Segmented
        options={[defaults ? 'Species schedule' : 'None', 'Own schedule']}
        selected={value.own ? 1 : 0}
        onChange={(index) => onChange({ ...value, own: index === 1 })}
      />
      {!value.own && (
        <Text lineBreakStrategyIOS="standard" style={text.subheadline}>
          {defaultScheduleLine(type, defaults, allYear)}
        </Text>
      )}
      {value.own && type === 'repot' && (
        <Field
          label="Every"
          suffix="months"
          placeholder="Required"
          value={value.growing}
          onChangeText={(growing) => onChange({ ...value, growing })}
          keyboardType="number-pad"
          accessibilityLabel={`${label}, months`}
        />
      )}
      {value.own && type !== 'repot' && (
        <>
          <Field
            label="Growing season, every"
            suffix="days"
            placeholder="Required"
            value={value.growing}
            onChangeText={(growing) => onChange({ ...value, growing })}
            keyboardType="number-pad"
            accessibilityLabel={`${label}, Growing season, days`}
          />
          {dormantOpen ? (
            <>
              <Field
                label="Dormant season, every"
                suffix="days"
                placeholder="Paused"
                value={value.dormant}
                onChangeText={(dormant) => onChange({ ...value, dormant })}
                keyboardType="number-pad"
                accessibilityLabel={`${label}, Dormant season, days`}
              />
              <Text lineBreakStrategyIOS="standard" style={text.footnote}>
                Blank pauses it in the Dormant season.
              </Text>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Sets how often in a Dormant season."
              onPress={() => setDormantOpen(true)}
              style={({ pressed }) => [styles.fold, pressed && pressedStyle.button]}
            >
              <Text style={text.subheadline}>
                In a Dormant season:{' '}
                {wholeNumber(value.dormant)
                  ? `every ${plural(Number(value.dormant), 'day')}`
                  : PAUSED}
              </Text>
              <Icon name="next" size={14} color={colors.tertiaryLabel} />
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  careType: { gap: space.s },
  careTypeHead: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  careTypeLabel: { ...text.subheadline, ...font.semibold, color: colors.label },
  fold: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.xs },
});
