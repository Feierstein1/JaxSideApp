import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { categoryColor, DARK, SUBMIT_CATEGORIES } from '@jax/shared';
import { api } from '@/api';
import { ApiRequestError } from '@/api/client';
import { sendScreened } from '@/discussion/screening';
import { categoryLabel } from '@/format';
import { getFreshReading } from '@/location/device';
import { categoryIcon } from '@/places/PlaceHeader';
import { serverErrors, type FieldErrors } from '@/forms';
import { Banner, Button, Chip, Field, FormError, PageTitle, Screen, styles } from '@/ui';
import { Text, TextInput } from '@/text';
import { showAlert } from '@/dialog';

/**
 * D276: suggest an edit to a place: a new name, a different category, the address, or the pin
 * moved to where you're standing. An admin approves it before anyone else sees the change.
 * Only the fields you change are sent.
 */
export default function SuggestPlaceEdit() {
  const { placeId, name: nameNow, category: categoryNow, address: addressNow } =
    useLocalSearchParams<{
      placeId: string;
      name?: string;
      category?: string;
      address?: string;
    }>();
  const [name, setName] = useState(nameNow ?? '');
  const [category, setCategory] = useState<string | undefined>(categoryNow);
  const [address, setAddress] = useState(addressNow ?? '');
  const [movePin, setMovePin] = useState(false);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  async function submit() {
    const body: Record<string, unknown> = {};
    if (name.trim() && name.trim() !== (nameNow ?? '')) body.name = name.trim();
    if (category && category !== categoryNow) body.category = category;
    if (address.trim() && address.trim() !== (addressNow ?? '')) body.address = address.trim();
    if (movePin) body.movePin = true;
    if (!Object.keys(body).length) {
      return setErrors({ form: 'Change something first: the name, category, address or pin.' });
    }
    if (note.trim()) body.note = note.trim();
    setErrors({});
    setBusy(true);
    try {
      const sent = await sendScreened(async (confirmWarning) => {
        const reading = await getFreshReading({ fresh: true });
        return api.post(`/api/v1/places/${placeId}/edit`, {
          reading,
          ...body,
          confirmWarning,
        });
      });
      if (!sent) return;
      showAlert(
        'Thanks, we’ll take a look',
        'A JaxSide admin checks every edit before it changes for everyone.',
        undefined,
        { icon: 'create-outline', tone: 'success' },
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
        title="Suggest an edit"
        subtitle="Wrong name, type, address or pin? An admin checks it before it changes."
        icon="create-outline"
      />
      <FormError>{errors.form}</FormError>
      <Field label="Name" value={name} onChangeText={setName} maxLength={30} error={errors.name} />
      <Text style={styles.label}>Category</Text>
      <View style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
        {SUBMIT_CATEGORIES.map((c) => (
          <Chip
            key={c}
            label={categoryLabel(c)}
            icon={categoryIcon(c)}
            iconColor={categoryColor(c)}
            active={category === c}
            onPress={() => setCategory(c)}
          />
        ))}
      </View>
      <Field
        label="Address"
        icon="location-outline"
        value={address}
        onChangeText={setAddress}
        maxLength={300}
        error={errors.address}
      />
      <Text style={styles.label}>Location on the map</Text>
      <View style={[styles.row, { flexWrap: 'wrap', gap: 8 }]}>
        <Chip
          label="Move the pin to where I’m standing"
          icon="navigate-outline"
          active={movePin}
          onPress={() => setMovePin((v) => !v)}
        />
      </View>
      {movePin ? (
        <Banner icon="navigate-outline" tone="info">
          Stand at the place: your current location becomes its pin if an admin approves it.
        </Banner>
      ) : null}
      <Text style={styles.label}>Note for the reviewer (optional)</Text>
      <TextInput
        accessibilityLabel="Note for the reviewer"
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
        placeholder="Anything that helps, like what changed"
        placeholderTextColor={DARK.placeholder}
        style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
      />
      <Button title="Send suggestion" onPress={() => void submit()} busy={busy} />
    </Screen>
  );
}
