import { useLocalSearchParams } from 'expo-router';
import { Compose } from '@/discussion/Compose';

export default function ComposeInPlace() {
  const { placeId, placeName, mode } = useLocalSearchParams<{
    placeId: string;
    placeName?: string;
    mode?: string;
  }>();
  return <Compose target={{ kind: 'business', placeId }} placeName={placeName} startMode={mode} />;
}
