import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { DARK } from '@jax/shared';
import { api } from '@/api';
import { ApiRequestError } from '@/api/client';
import { serverErrors, type FieldErrors } from '@/forms';
import { Banner, Button, Chip, Field, FormError, PageTitle, Screen, styles } from '@/ui';
import { Text, TextInput } from '@/text';
import { showAlert } from '@/dialog';

/**
 * D291: "Is this your event?" JaxSide listed some events from public information. The
 * organizer can ask for it to come down, or say it's theirs to take over (they then post it
 * themselves as an organizer; the JaxSide listing comes down).
 */
export default function EventRequest() {
  const { eventId, title } = useLocalSearchParams<{ eventId: string; title?: string }>();
  const [kind, setKind] = useState<'remove' | 'claim'>('remove');
  const [name, setName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErrors({});
    setBusy(true);
    try {
      await api.post(`/api/v1/events/${eventId}/owner-request`, {
        kind,
        name: name.trim(),
        contactEmail: contactEmail.trim(),
        message: message.trim() || undefined,
      });
      showAlert(
        'Thanks, we got it',
        kind === 'remove'
          ? 'We’ll take a look and email you, usually within a day.'
          : 'We’ll email you about taking it over.',
        undefined,
        { icon: 'checkmark-circle-outline', tone: 'success' },
      );
      router.back();
    } catch (e) {
      setErrors(e instanceof ApiRequestError ? serverErrors(e) : { form: 'Couldn’t send it.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen keyboard>
      <PageTitle
        title="Is this your event?"
        subtitle={title ? `“${title}”` : undefined}
        icon="person-circle-outline"
      />
      <Banner icon="information-circle-outline" tone="info">
        JaxSide listed this from public information to help people find things to do. If it’s yours,
        we’re glad to take it down or hand it over.
      </Banner>
      <FormError>{errors.form}</FormError>
      <View style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
        <Chip
          label="Take it down"
          icon="trash-outline"
          active={kind === 'remove'}
          onPress={() => setKind('remove')}
        />
        <Chip
          label="It’s mine: I’ll manage it"
          icon="person-outline"
          active={kind === 'claim'}
          onPress={() => setKind('claim')}
        />
      </View>
      <Field
        label="Your name"
        value={name}
        onChangeText={setName}
        maxLength={80}
        error={errors.name}
      />
      <Field
        label="Email we can reach you at"
        icon="mail-outline"
        value={contactEmail}
        onChangeText={setContactEmail}
        maxLength={254}
        autoCapitalize="none"
        keyboardType="email-address"
        error={errors.contactEmail}
      />
      <Text style={styles.label}>Anything we should know (optional)</Text>
      <TextInput
        accessibilityLabel="Message"
        value={message}
        onChangeText={setMessage}
        maxLength={500}
        multiline
        placeholder="For example, how you’re connected to the event"
        placeholderTextColor={DARK.placeholder}
        style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]}
      />
      <Button
        title="Send"
        onPress={() => void submit()}
        busy={busy}
        disabled={name.trim().length < 2 || !contactEmail.includes('@')}
      />
    </Screen>
  );
}
