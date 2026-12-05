import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';

import { colors, radius } from '../../src/ui/theme';

vi.mock('react-native', () => ({
  DynamicColorIOS: (shades: object) => shades,
  StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
  useColorScheme: () => 'light',
}));
vi.mock('expo-router', () => ({
  Color: { ios: new Proxy({}, { get: (_, name) => `ios ${String(name)}` }) },
  DarkTheme: { colors: {} },
  DefaultTheme: { colors: {} },
}));

type Appearance = 'light' | 'dark' | 'highContrastLight' | 'highContrastDark';

const MIRRORED: Record<string, keyof typeof colors> = {
  '--background': 'background',
  '--ground': 'background',
  '--surface': 'surface',
  '--raised': 'raised',
  '--label': 'label',
  '--ink': 'label',
  '--secondary-label': 'secondaryLabel',
  '--ink-quiet': 'secondaryLabel',
  '--separator': 'separator',
  '--fill': 'fill',
  '--outline': 'outline',
  '--tint': 'tint',
  '--tint-soft': 'tintSoft',
  '--caution': 'caution',
  '--water': 'water',
  '--fertilize': 'fertilize',
  '--repot': 'repot',
  '--sun': 'sun',
};

const STYLESHEETS = ['src/app.css', 'src/landing.css', 'public/pages.css'];

const read = (stylesheet: string) =>
  readFileSync(new URL(`../${stylesheet}`, import.meta.url), 'utf8');

function spelling(color: string): string {
  if (color.startsWith('#')) return color.toLowerCase();
  return (color.match(/[\d.]+/g) ?? []).map(Number).join(' ');
}

function mirroredDeclarations(stylesheet: string) {
  const found: { name: string; appearance: Appearance; value: string }[] = [];
  let appearance: Appearance = 'light';
  for (const line of read(stylesheet).split('\n')) {
    if (line.startsWith('@media')) {
      const dark = line.includes('prefers-color-scheme: dark');
      const moreContrast = line.includes('prefers-contrast: more');
      if (dark) appearance = moreContrast ? 'highContrastDark' : 'dark';
      else appearance = moreContrast ? 'highContrastLight' : 'light';
    } else if (line === '}') {
      appearance = 'light';
    }
    const [, name, value] = /^\s*(--[a-z-]+):\s*(.+);$/.exec(line) ?? [];
    if (name && value && name in MIRRORED) found.push({ name, appearance, value });
  }
  return found;
}

test.each(STYLESHEETS)("%s repeats the app's colours as theme.ts has them", (stylesheet) => {
  const declarations = mirroredDeclarations(stylesheet);

  for (const { name, appearance, value } of declarations) {
    const shades: unknown = colors[MIRRORED[name]];
    const expected =
      typeof shades === 'string' ? shades : (shades as Record<Appearance, string>)[appearance];
    expect(spelling(value), `${name} in ${appearance}`).toBe(spelling(expected));
  }
  const tints = declarations.filter(({ name }) => name === '--tint');
  expect(tints.map(({ appearance }) => appearance)).toEqual(['light', 'dark']);
  if (stylesheet === 'src/app.css') {
    const labels = declarations.filter(({ name }) => name === '--label');
    expect(labels.map(({ appearance }) => appearance)).toEqual([
      'light',
      'dark',
      'highContrastLight',
      'highContrastDark',
    ]);
  }
});

test("app.css repeats theme.ts's radii", () => {
  const stylesheet = read('src/app.css');

  for (const [step, size] of Object.entries(radius)) {
    expect(stylesheet).toContain(`--radius-${step}: ${size}px;`);
  }
});
