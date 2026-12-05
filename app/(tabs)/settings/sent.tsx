import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, font, group, space, text } from '@/src/ui/theme';
import { sharing, useSharingState } from '@/src/ui/useSharing';

export default function SentScreen() {
  const { lastSent } = useSharingState();
  const batches = [
    { title: 'Waiting to go', batch: sharing.waiting(), emptyLine: 'Nothing is waiting.' },
    { title: 'Last sent', batch: lastSent, emptyLine: 'Nothing on record.' },
  ];

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      {batches.map(({ title, batch, emptyLine }) => (
        <View key={title}>
          <Text accessibilityRole="header" style={[group.section, styles.head]}>
            {title}
          </Text>
          <View style={[group.box, styles.box]}>
            {batch === null ? (
              <Text style={text.subheadline}>{emptyLine}</Text>
            ) : (
              <Text selectable style={styles.json}>
                {JSON.stringify(JSON.parse(batch), null, 2)}
              </Text>
            )}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: space.xxl },
  head: { marginHorizontal: space.xl, marginTop: space.xl, marginBottom: space.s },
  box: { padding: space.m },
  json: { ...text.footnote, ...font.code, color: colors.label },
});
