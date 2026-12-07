import { Color, DarkTheme, DefaultTheme, type Theme } from 'expo-router';
import { DynamicColorIOS, StyleSheet, useColorScheme, type ColorSchemeName } from 'react-native';

const MEDICI = { light: '#417777', dark: '#7fb8b8' };
// `assets/icon.svg` and app.json's splash repeat Ecru and Medici's light shade.
const ECRU = { light: '#c0b490', dark: '#3a3526' };
const OLIVE = '#d1bd1a';

// The light ground is as pale as the tint's 4.5:1 on it allows (4.54:1); dark's raised surface
// as light as caution's 4.5:1 on it allows (4.55:1).
const GROUND = { light: '#f5f2e9', dark: '#1a1713' };
const SURFACE = { light: '#faf7ef', dark: '#221e19' };
const RAISED = { light: '#fffdf8', dark: '#2b2620' };

// React Native draws text black unless told otherwise: every Text takes its colour through `text`.
export const colors = {
  background: DynamicColorIOS(GROUND),
  surface: DynamicColorIOS(SURFACE),
  raised: DynamicColorIOS(RAISED),
  sheet: DynamicColorIOS(RAISED),
  floating: Color.ios.tertiarySystemBackground,
  label: DynamicColorIOS({
    light: '#1f1c16',
    dark: '#efe9dc',
    highContrastLight: '#000000',
    highContrastDark: '#ffffff',
  }),
  secondaryLabel: DynamicColorIOS({
    light: '#675f51',
    dark: 'rgba(239, 233, 220, 0.64)',
    highContrastDark: 'rgba(239, 233, 220, 0.74)',
  }),
  tertiaryLabel: Color.ios.tertiaryLabel,
  placeholder: Color.ios.placeholderText,
  separator: DynamicColorIOS({
    light: 'rgba(70, 56, 24, 0.12)',
    dark: 'rgba(255, 240, 210, 0.10)',
  }),
  outline: DynamicColorIOS({ light: 'rgba(70, 56, 24, 0.16)', dark: 'rgba(255, 240, 210, 0.14)' }),
  fill: DynamicColorIOS({ light: 'rgba(120, 100, 60, 0.09)', dark: 'rgba(255, 240, 210, 0.07)' }),
  tint: DynamicColorIOS(MEDICI),
  // One shade in both modes: iOS's white label reads 4.7:1 on it; on dark's paler tint, 1.9:1.
  confirm: MEDICI.light,
  onTint: DynamicColorIOS({ light: '#ffffff', dark: '#0e2626' }),
  // Never under quiet or tinted text: secondaryLabel reads 3.0:1 and tint 2.46:1 on it in light.
  tintSoft: DynamicColorIOS(ECRU),
  // Under ink only: tinted words read under 4.5:1 on it.
  tintFill: DynamicColorIOS({
    light: 'rgba(65, 119, 119, 0.26)',
    dark: 'rgba(127, 184, 184, 0.32)',
  }),
  // Decorative text only: the tint reads 3.8:1 on it in light mode.
  photoPlaceholder: DynamicColorIOS({ light: '#e6dfcd', dark: '#2a261d' }),
  // Light mode takes systemRed's Increase Contrast shade: the default reads about 3.5:1 on a card.
  danger: DynamicColorIOS({ light: '#d70015', dark: '#ff453a', highContrastDark: '#ff6961' }),
  // Each status colour reads at least 4.5:1 as a status line.
  caution: DynamicColorIOS({ light: '#681916', dark: '#d86f62', highContrastDark: '#e07d70' }),
  // Dark enough in dark mode for caution to read 4.5:1 on it.
  cautionSoft: DynamicColorIOS({ light: '#fdecea', dark: '#361a18' }),
  dueToday: DynamicColorIOS(MEDICI),
  water: DynamicColorIOS({ light: '#4f7090', dark: '#8aa9c6' }),
  fertilize: DynamicColorIOS({ light: '#8f8338', dark: '#bdb070' }),
  repot: DynamicColorIOS({ light: '#8a4a3e', dark: '#c07b6e' }),
  note: Color.ios.systemGray,
  sun: OLIVE,
  // Reads 5.7:1 or better on `scrim` over the test garden's brightest photos (#64).
  onPhoto: '#ffffff',
  onPhotoQuiet: 'rgba(255, 255, 255, 0.85)',
  onPhotoButton: 'rgba(0, 0, 0, 0.45)',
  // A gradient, not a blur, so Reduce Transparency changes nothing.
  scrim:
    'linear-gradient(to bottom, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.35) 45%, rgba(0, 0, 0, 0.7) 100%)',
  markerShadow: '0 0 0 1px rgba(0, 0, 0, 0.35), 0 1px 4px rgba(0, 0, 0, 0.4)',
};

// Plain hex: parts of the navigation library compute with these, which a semantic colour can't.
export function navigationTheme(scheme: ColorSchemeName | null): Theme {
  const dark = scheme === 'dark';
  const base = dark ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: dark ? MEDICI.dark : MEDICI.light,
      background: dark ? GROUND.dark : GROUND.light,
      card: dark ? GROUND.dark : GROUND.light,
    },
  };
}

// `inner` is `surface` less a surface's 12 pt padding.
export const radius = { surface: 24, inner: 12, pill: 999 } as const;

const RAISED_STYLE = StyleSheet.create({
  light: {
    backgroundColor: colors.raised,
    boxShadow: '0 1px 2px rgba(70, 56, 24, 0.08), 0 6px 18px rgba(70, 56, 24, 0.09)',
  },
  dark: { backgroundColor: colors.raised },
});

// iOS clips a shadow with its view's content: a raised view never sets `overflow: 'hidden'`.
export function useRaised() {
  return RAISED_STYLE[useColorScheme() === 'dark' ? 'dark' : 'light'];
}

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 20, xxl: 24, xxxl: 32 } as const;

// One static face per weight: SDK 57 draws no variable font.
// The family's own name: a PostScript name falls back to the regular face and drops the italic.
const NUNITO = 'Nunito Sans';
const YOUNG_SERIF = 'Young Serif';
export const font = {
  regular: { fontFamily: NUNITO, fontWeight: '400' },
  italic: { fontFamily: NUNITO, fontWeight: '400', fontStyle: 'italic' },
  semibold: { fontFamily: NUNITO, fontWeight: '600' },
  bold: { fontFamily: NUNITO, fontWeight: '700' },
  title: { fontFamily: YOUNG_SERIF, fontWeight: '400' },
  code: { fontFamily: 'Menlo', fontWeight: '400' },
} as const;

export const text = StyleSheet.create({
  title1: { ...font.title, fontSize: 28, color: colors.label },
  title2: { ...font.title, fontSize: 22, color: colors.label },
  headline: { ...font.semibold, fontSize: 17, color: colors.label },
  body: { ...font.regular, fontSize: 17, color: colors.label },
  subheadline: { ...font.regular, fontSize: 15, color: colors.secondaryLabel },
  footnote: { ...font.regular, fontSize: 13, color: colors.secondaryLabel },
});

// iOS's Title 2 stops at 56 pt; React Native's 3.57 (79 pt) broke a sheet's title mid-word (#90).
export const TITLE2_MAX_SCALE = 56 / 22;

export const headerFonts = {
  headerTitleStyle: font.semibold,
  headerLargeTitleStyle: font.title,
} as const;

// For controls UIKit or SwiftUI hit-tests (a header button, a MenuView's view): no hitSlop there.
export const target = StyleSheet.create({
  text: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});

// React Native scales text by 1.35 at xxxLarge and by 1.79 at the first accessibility size.
export function accessibilitySize(fontScale: number): boolean {
  return fontScale > 1.5;
}

export const pressedStyle = StyleSheet.create({
  button: { opacity: 0.5 },
  row: { backgroundColor: colors.fill },
});

export const group = StyleSheet.create({
  box: {
    marginHorizontal: space.l,
    borderRadius: radius.surface,
    borderCurve: 'continuous',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.separator },
  header: { ...text.headline, color: colors.secondaryLabel },
  section: text.title2,
});
