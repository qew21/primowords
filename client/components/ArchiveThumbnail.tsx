import { Image, View } from 'react-native';
import { sheetSide, thumbnailSheets, thumbnailSlots } from '../lib/archive-thumbnails';
import { useAppTheme } from './AppThemeProvider';

export function ArchiveThumbnail({ id, size = 48 }: { id: string; size?: number }) {
  const { colors } = useAppTheme();
  const slot = thumbnailSlots[id];
  if (slot === undefined) return null;
  const sheet = Math.floor(slot / (sheetSide * sheetSide));
  const column = slot % sheetSide;
  const row = Math.floor(slot / sheetSide) % sheetSide;
  const extent = size * sheetSide;
  return (
    <View pointerEvents="none" style={{
      alignSelf: 'center', width: size, height: size, overflow: 'hidden', flexShrink: 0,
      borderRadius: 12, backgroundColor: colors.muted,
    }}>
      <Image
        alt=""
        accessible={false}
        source={thumbnailSheets[sheet]}
        resizeMode="stretch"
        fadeDuration={0}
        style={{ position: 'absolute', width: extent, height: extent, left: -column * size, top: -row * size }}
      />
    </View>
  );
}
