import { useState, type ReactNode } from 'react';
import type { ColorValue } from 'react-native';

import type { CareEvent, CareEventType } from '@/src/core/careLog';
import { Field } from '@/src/ui/Form';
import { optionalNumber, potSizeProblem } from '@/src/ui/formInput';
import { Icon, type IconName } from '@/src/ui/Icon';
import { colors } from '@/src/ui/theme';
import { CARE_WORDS } from '@/src/ui/words';

export const CARE_COPY: Record<
  CareEventType,
  { symbol: IconName; hue: ColorValue; label: string; done: string }
> = {
  water: { symbol: 'water', hue: colors.water, ...CARE_WORDS.water },
  fertilize: { symbol: 'fertilize', hue: colors.fertilize, ...CARE_WORDS.fertilize },
  repot: { symbol: 'repot', hue: colors.repot, ...CARE_WORDS.repot },
  note: { symbol: 'note', hue: colors.note, ...CARE_WORDS.note },
  soilCheck: { symbol: 'notDry', hue: colors.water, ...CARE_WORDS.soilCheck },
};

export function CareSymbol({ type, size }: { type: CareEventType; size: number }) {
  const { symbol, hue } = CARE_COPY[type];
  return <Icon name={symbol} size={size} color={hue} />;
}

export function useCareEventDetails(
  type: CareEventType,
  event?: Partial<Pick<CareEvent, 'note' | 'potSizeCm' | 'soil'>>,
) {
  const [note, setNote] = useState(event?.note ?? '');
  const [potSizeCm, setPotSizeCm] = useState(event?.potSizeCm?.toString() ?? '');
  const [soil, setSoil] = useState(event?.soil ?? '');

  let fields: ReactNode = null;
  if (type === 'note') {
    fields = (
      <Field
        label="What did you notice?"
        placeholder="Pests, a new leaf…"
        value={note}
        onChangeText={setNote}
        multiline
        autoFocus={note === ''}
      />
    );
  }
  if (type === 'repot') {
    fields = (
      <>
        <Field
          label="New pot size"
          suffix="cm"
          placeholder="Optional"
          value={potSizeCm}
          onChangeText={setPotSizeCm}
          keyboardType="decimal-pad"
        />
        <Field label="Soil" placeholder="Optional" value={soil} onChangeText={setSoil} />
      </>
    );
  }

  return {
    fields,
    values: {
      note: type === 'note' ? note : undefined,
      potSizeCm: type === 'repot' ? optionalNumber(potSizeCm) : undefined,
      soil: type === 'repot' ? soil : undefined,
    },
    complete: type !== 'note' || note.trim() !== '',
    changed:
      type === 'note'
        ? note !== (event?.note ?? '')
        : type === 'repot' &&
          (potSizeCm !== (event?.potSizeCm?.toString() ?? '') || soil !== (event?.soil ?? '')),
    problem: type === 'repot' ? potSizeProblem(potSizeCm) : null,
  };
}
