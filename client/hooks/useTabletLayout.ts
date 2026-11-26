import { useWindowDimensions } from 'react-native';

const TABLET_MIN_WIDTH = 600;

export function useTabletLayout() {
  const { width } = useWindowDimensions();
  return width >= TABLET_MIN_WIDTH;
}
