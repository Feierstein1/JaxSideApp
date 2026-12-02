import { useLocalSearchParams } from 'expo-router';
import { Compose } from '@/discussion/Compose';

/** A new area post, or (D125) a post in a citywide topic when opened with its ID. */
export default function ComposeGeneral() {
  const { topicId, topicTitle, mode } = useLocalSearchParams<{
    topicId?: string;
    topicTitle?: string;
    mode?: string;
  }>();
  return <Compose target={{ kind: 'general', topicId, topicTitle }} startMode={mode} />;
}
