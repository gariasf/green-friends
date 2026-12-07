import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import {
  ActionSheetIOS,
  Image,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type ImageStyle,
} from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { findFocus } from '@/modules/photo-focus';
import {
  coverFrame,
  photosWithoutFocus,
  setPhotoFocus,
  setPlantPhoto,
  type Focus,
  type PhotoFiles,
} from '@/src/core/photos';
import { db } from '@/src/db/client';
import { alertError, TextButton } from '@/src/ui/Form';
import { colors, font, pressedStyle, radius, space, text } from '@/src/ui/theme';
import { recordUsage } from '@/src/ui/useSharing';

// In Documents, which the system never clears (ADR-0001).
const folder = new Directory(Paths.document, 'photos');

export const photoFiles: PhotoFiles = {
  store(source, filename) {
    folder.create({ intermediates: true, idempotent: true });
    new File(source).moveSync(new File(folder, filename));
  },
  write(filename, bytes) {
    folder.create({ intermediates: true, idempotent: true });
    new File(folder, filename).writeSync(bytes);
  },
  read(filename) {
    return new File(folder, filename).bytesSync();
  },
  remove(filename) {
    deleteIfThere(new File(folder, filename));
  },
  removeAll() {
    if (folder.exists) folder.delete();
  },
};

export function photoUri(filename: string | null): string | null {
  return filename === null ? null : Paths.join(folder, filename);
}

export async function findMissingFocus(): Promise<void> {
  for (const photo of photosWithoutFocus(db)) {
    try {
      setPhotoFocus(db, photo.id, await findFocus(Paths.join(folder, photo.filename)));
    } catch {
      // Framed on its centre until the next launch tries again.
    }
  }
}

export function useFindMissingFocus(): void {
  useEffect(() => void findMissingFocus(), []);
}

const LONG_EDGE = 1600;

type PhotoSource = 'camera' | 'library';

export type Picked = {
  prepared: string;
  focus: Focus | null;
  source: PhotoSource;
  framed: boolean;
};

type Found = { prepared: string; focus: Focus; byVision: boolean; source: PhotoSource };

export const HERO_HEIGHT = 0.92;

export function usePhotoPicker(onPick: (picked: Picked) => void): {
  choose: () => void;
  framing: ReactNode;
} {
  const [found, setFound] = useState<Found | null>(null);
  return {
    choose: () => void choosePhoto(setFound),
    framing: found && (
      <FramePhoto
        key={found.prepared}
        found={found}
        onCancel={() => {
          deleteIfThere(new File(found.prepared));
          setFound(null);
        }}
        onUse={(focus, moved) => {
          setFound(null);
          onPick({
            prepared: found.prepared,
            focus: found.byVision || moved ? focus : null,
            source: found.source,
            framed: moved,
          });
        }}
      />
    ),
  };
}

async function choosePhoto(onFound: (found: Found) => void): Promise<void> {
  let prepared: string | null = null;
  try {
    const picked = await pickPhoto();
    if (!picked) return;
    const { source } = picked;
    prepared = picked.prepared;
    const file = prepared;
    const found = await findFocus(file).then(
      (focus) => ({ prepared: file, focus, byVision: true, source }),
      async () => {
        const { width, height } = await Image.getSize(file);
        return {
          prepared: file,
          focus: { x: 0.5, y: 0.5, aspect: width / height },
          byVision: false,
          source,
        };
      },
    );
    onFound(found);
  } catch (error) {
    if (prepared) deleteIfThere(new File(prepared));
    alertError('Could not add the photo', error);
  }
}

export function replacePhoto(plantId: string, picked: Picked): void {
  setPlantPhoto(db, photoFiles, plantId, picked.prepared, picked.focus);
  recordUsage('plant_changed', { change: 'photo' });
  if (picked.framed) recordUsage('plant_changed', { change: 'frame' });
}

export function useStagedPhoto(): { picked: Picked | null; stage: (next: Picked) => void } {
  const [picked, setPicked] = useState<Picked | null>(null);
  const staged = useRef<Picked | null>(null);
  useEffect(
    () => () => {
      if (staged.current) deleteIfThere(new File(staged.current.prepared));
    },
    [],
  );
  const stage = useCallback((next: Picked) => {
    if (staged.current) deleteIfThere(new File(staged.current.prepared));
    staged.current = next;
    setPicked(next);
  }, []);
  return { picked, stage };
}

export function PhotoRow({
  uri,
  focus,
  name,
  onChoose,
}: {
  uri: string | null;
  focus?: Focus | null;
  name: string;
  onChoose: () => void;
}) {
  const label = uri ? 'Replace photo' : 'Add photo';
  return (
    <View style={styles.photoRow}>
      <Pressable
        accessible={false}
        onPress={onChoose}
        style={({ pressed }) => pressed && pressedStyle.button}
      >
        <PlantPhoto uri={uri} focus={focus} size={64} name={name} />
      </Pressable>
      <TextButton label={label} onPress={onChoose} />
    </View>
  );
}

const FRAME_HEIGHT = 0.45;

function FramePhoto({
  found,
  onCancel,
  onUse,
}: {
  found: Found;
  onCancel: () => void;
  onUse: (focus: Focus, moved: boolean) => void;
}) {
  const [focus, setFocus] = useState(found.focus);
  const moved = focus !== found.focus;
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const width = Math.min(window.width - 2 * space.l, window.height * FRAME_HEIGHT * focus.aspect);
  const height = width / focus.aspect;
  const pan = useMemo(() => {
    const on = (at: number, length: number) => Math.min(1, Math.max(0, at / length));
    const move = ({ nativeEvent }: GestureResponderEvent) =>
      setFocus((point) => ({
        ...point,
        x: on(nativeEvent.locationX, width),
        y: on(nativeEvent.locationY, height),
      }));
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: move,
      onPanResponderMove: move,
      onPanResponderTerminationRequest: () => false,
    });
  }, [width, height]);
  const heroWidth = 132;
  const heroHeight = heroWidth * HERO_HEIGHT;
  const square = heroHeight;

  return (
    // Full screen, as iOS's own crop is: a sheet's pan takes the drag away from the marker.
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
      <View style={[styles.sheet, { paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <TextButton label="Cancel" header onPress={onCancel} />
          <Text accessibilityRole="header" style={text.headline}>
            Frame photo
          </Text>
          <TextButton label="Use Photo" header onPress={() => onUse(focus, moved)} />
        </View>
        <Text style={[text.subheadline, styles.hint]}>
          Drag to the part of the plant to keep in view.
        </Text>
        <View
          {...pan.panHandlers}
          accessible
          accessibilityLabel="Photo, framed where the plant was found"
          style={[styles.whole, { width, height }]}
        >
          <Image source={{ uri: found.prepared }} style={StyleSheet.absoluteFill} />
          <View
            pointerEvents="none"
            style={[styles.marker, { left: focus.x * width - 14, top: focus.y * height - 14 }]}
          />
        </View>
        <View accessibilityElementsHidden style={styles.previews}>
          <View style={styles.preview}>
            <PlantPhoto uri={found.prepared} focus={focus} size={square} name="" />
            <Text style={text.footnote}>In the Garden</Text>
          </View>
          <View style={styles.preview}>
            <View style={[styles.hero, { width: heroWidth, height: heroHeight }]}>
              <Image
                source={{ uri: found.prepared }}
                style={coverStyle(focus, heroWidth, heroHeight)}
              />
            </View>
            <Text style={text.footnote}>On its page</Text>
          </View>
        </View>
      </View>
    </Modal>
  );
}

async function pickPhoto(): Promise<{ prepared: string; source: PhotoSource } | null> {
  const source = await chooseSource();
  if (source === null) return null;
  if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error('Allow Green Friends to use the camera in Settings, then try again.');
  }
  const picked = await (source === 'camera'
    ? ImagePicker.launchCameraAsync()
    : ImagePicker.launchImageLibraryAsync());
  if (picked.canceled) return null;
  const { uri } = picked.assets[0];
  try {
    return { prepared: await prepare(uri), source };
  } finally {
    deleteIfThere(new File(uri));
  }
}

export async function prepare(uri: string, longEdge = LONG_EDGE): Promise<string> {
  // Decoded first, EXIF orientation applied, so the long edge is the one the photo shows with.
  const loading = ImageManipulator.manipulate(uri);
  const original = await loading.renderAsync();
  const resizing = ImageManipulator.manipulate(original);
  const { width, height } = original;
  if (Math.max(width, height) > longEdge) {
    resizing.resize(width >= height ? { width: longEdge } : { height: longEdge });
  }
  const resized = await resizing.renderAsync();
  const prepared = await resized.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  // Native images hold megabytes each; free them now rather than at the next garbage collection.
  for (const native of [loading, original, resizing, resized]) native.release();
  return prepared.uri;
}

function chooseSource(): Promise<'camera' | 'library' | null> {
  return new Promise((resolve) =>
    ActionSheetIOS.showActionSheetWithOptions(
      { options: ['Take Photo', 'Choose from Library', 'Cancel'], cancelButtonIndex: 2 },
      (index) => resolve(index === 0 ? 'camera' : index === 1 ? 'library' : null),
    ),
  );
}

function deleteIfThere(file: File): void {
  if (file.exists) file.delete();
}

export function coverStyle(focus: Focus | null, width: number, height: number): ImageStyle {
  if (!focus) return StyleSheet.absoluteFill;
  return { position: 'absolute', ...coverFrame(focus, width, height) };
}

export function PlantPhoto({
  uri,
  focus = null,
  size,
  name,
  radius: borderRadius,
}: {
  uri: string | null;
  focus?: Focus | null;
  size: number;
  name: string;
  radius?: number;
}) {
  return (
    <View
      accessibilityElementsHidden
      style={[
        styles.photo,
        { width: size, height: size },
        borderRadius != null && { borderRadius },
      ]}
    >
      {uri ? (
        <Image source={{ uri }} style={coverStyle(focus, size, size)} />
      ) : (
        <Initial name={name} size={size} />
      )}
    </View>
  );
}

export function Initial({ name, size }: { name: string; size: number }) {
  return (
    <Text
      allowFontScaling={false}
      style={[font.title, { fontSize: size * 0.3, color: colors.tint }]}
    >
      {name.trim().charAt(0).toUpperCase()}
    </Text>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background, alignItems: 'center' },
  bar: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.l,
    paddingTop: space.s,
  },
  hint: { marginTop: space.s, marginBottom: space.l, marginHorizontal: space.l },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: space.m },
  whole: { borderRadius: radius.inner, borderCurve: 'continuous', overflow: 'hidden' },
  marker: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    borderWidth: 3,
    borderColor: colors.onPhoto,
    boxShadow: colors.markerShadow,
  },
  previews: { flexDirection: 'row', gap: space.xxl, marginTop: space.xxl },
  preview: { alignItems: 'center', gap: space.s },
  hero: { borderRadius: radius.inner, borderCurve: 'continuous', overflow: 'hidden' },
  photo: {
    borderRadius: radius.inner,
    borderCurve: 'continuous',
    backgroundColor: colors.photoPlaceholder,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
