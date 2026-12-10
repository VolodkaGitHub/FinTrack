import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Collapse,
  FileInput,
  Group,
  Paper,
  PasswordInput,
  PinInput,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import {
  IconBell,
  IconDatabase,
  IconDeviceDesktop,
  IconDeviceMobile,
  IconDownload,
  IconFileImport,
  IconFingerprint,
  IconLock,
  IconLogout,
  IconShieldLock,
  IconSparkles,
  IconUser,
} from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage, fieldErrors } from '../api/client';
import { dataApi, userApi } from '../api/endpoints';
import { invalidateEntity, useAccounts, useEntityMutation, useSessions } from '../api/hooks';
import type { ImportResult, ImportRowStatus } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { PageHeader } from '../components/common';
import { periodFromPreset, PeriodSelect, type Period } from '../components/PeriodSelect';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { isBiometricAvailable } from '../lock/biometric';
import { useLock } from '../lock/LockProvider';
import { isCryptoAvailable, isValidPin } from '../lock/pin';
import { blobErrorMessage, saveResponse } from '../utils/download';
import { CURRENCIES, formatDate, formatDateTime, formatMoney, TYPE_LABELS } from '../utils/format';

const TABS = ['profile', 'security', 'data'] as const;
type SettingsTab = (typeof TABS)[number];

/** Налаштування розкладено на три вкладки; потрібну можна відкрити посиланням /settings?tab=data. */
export default function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') as SettingsTab | null;
  const tab: SettingsTab = requested && TABS.includes(requested) ? requested : 'profile';
  return (
    <>
      <PageHeader title="Налаштування" description="Профіль, безпека та ваші дані" />
      <Tabs value={tab} onChange={(value) => setParams(value && value !== 'profile' ? { tab: value } : {}, { replace: true })} keepMounted={false}>
        <Tabs.List mb="lg">
          <Tabs.Tab value="profile" leftSection={<IconUser size={16} />}>
            Профіль
          </Tabs.Tab>
          <Tabs.Tab value="security" leftSection={<IconShieldLock size={16} />}>
            Безпека
          </Tabs.Tab>
          <Tabs.Tab value="data" leftSection={<IconDatabase size={16} />}>
            Дані
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="profile">
          <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
            <ProfileSection />
            <SessionsSection />
          </SimpleGrid>
        </Tabs.Panel>
        <Tabs.Panel value="security">
          <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="lg">
            <SecuritySection />
            <PasswordSection />
          </SimpleGrid>
        </Tabs.Panel>
        <Tabs.Panel value="data">
          <Stack gap="lg">
            <ImportSection />
            <ExportSection />
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </>
  );
}

function ProfileSection() {
  const { user, setUser } = useAuth();
  const queryClient = useQueryClient();
  const form = useForm({
    initialValues: { displayName: user?.displayName ?? '', currency: user?.currency ?? 'UAH' },
    validate: { displayName: (value) => (value.trim() ? null : 'Вкажіть ім’я') },
  });
  const save = useEntityMutation('user', userApi.update, {
    success: 'Профіль оновлено',
    onSuccess: (updated) => {
      setUser(updated);
      invalidateEntity(queryClient, 'transactions');
    },
  });
  return (
    <Paper withBorder radius="md" p="lg">
      <Title order={4} mb="md">
        Профіль
      </Title>
      <form onSubmit={form.onSubmit((values) => save.mutate({ displayName: values.displayName.trim(), currency: values.currency }))}>
        <Stack>
          <TextInput label="Email" value={user?.email ?? ''} disabled description={user?.authProvider === 'GOOGLE' ? 'Вхід через Google' : undefined} />
          <TextInput label="Ім’я" {...form.getInputProps('displayName')} />
          <Select label="Валюта обліку" data={CURRENCIES} allowDeselect={false} {...form.getInputProps('currency')} />
          <Group justify="flex-end">
            <Button type="submit" loading={save.isPending}>
              Зберегти
            </Button>
          </Group>
        </Stack>
      </form>
      <Group gap="xs" mt="md">
        <Button variant="subtle" size="xs" leftSection={<IconSparkles size={14} />} onClick={() => user && setUser({ ...user, onboardingCompleted: false })}>
          Показати вступ ще раз
        </Button>
        <BrowserNotificationsButton />
      </Group>
    </Paper>
  );
}

function BrowserNotificationsButton() {
  const [permission, setPermission] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  if (permission === 'unsupported' || permission === 'granted') {
    return null;
  }
  return (
    <Button variant="subtle" size="xs" leftSection={<IconBell size={14} />} onClick={() => void Notification.requestPermission().then(setPermission)}>
      Дозволити системні сповіщення браузера
    </Button>
  );
}

function PasswordSection() {
  const { user, setUser } = useAuth();
  const form = useForm({
    initialValues: { currentPassword: '', newPassword: '', confirm: '' },
    validate: {
      newPassword: (value) => (value.length >= 8 && /\d/.test(value) && /\p{L}/u.test(value) ? null : 'Щонайменше 8 символів, літери та цифри'),
      confirm: (value, values) => (value === values.newPassword ? null : 'Паролі не збігаються'),
    },
  });
  const change = useAsyncAction(
    async (values: typeof form.values) => {
      await userApi.changePassword({ currentPassword: values.currentPassword || undefined, newPassword: values.newPassword });
      notifications.show({ color: 'teal', message: 'Пароль змінено' });
      form.reset();
      if (user && !user.hasPassword) {
        setUser({ ...user, hasPassword: true });
      }
    },
    (error) => {
      form.setErrors(fieldErrors(error));
      notifications.show({ color: 'red', message: errorMessage(error) });
    },
  );
  const submit = form.onSubmit((values) => void change.run(values));
  return (
    <Paper withBorder radius="md" p="lg">
      <Title order={4} mb="md">
        {user?.hasPassword ? 'Зміна пароля' : 'Встановити пароль'}
      </Title>
      <form onSubmit={submit}>
        <Stack>
          {user?.hasPassword && <PasswordInput label="Поточний пароль" autoComplete="current-password" {...form.getInputProps('currentPassword')} />}
          <PasswordInput label="Новий пароль" autoComplete="new-password" {...form.getInputProps('newPassword')} />
          <PasswordInput label="Повторіть новий пароль" autoComplete="new-password" {...form.getInputProps('confirm')} />
          <Group justify="flex-end">
            <Button type="submit" loading={change.loading}>
              Змінити пароль
            </Button>
          </Group>
        </Stack>
      </form>
    </Paper>
  );
}

function PinField({ label, length, value, onChange }: { label: string; length: number; value: string; onChange: (value: string) => void }) {
  return (
    <div>
      <Text size="sm" fw={500} mb={4}>
        {label}
      </Text>
      <PinInput length={length} type="number" mask value={value} onChange={onChange} />
    </div>
  );
}

/** REQ-4.4: PIN-код / біометрія на цьому пристрої. */
function SecuritySection() {
  const lock = useLock();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [changing, setChanging] = useState(false);
  const biometric = useQuery({ queryKey: ['biometric-available'], queryFn: isBiometricAvailable, staleTime: Infinity });

  const savePin = async () => {
    if (!isValidPin(pin) || pin !== confirm) {
      notifications.show({ color: 'red', message: 'PIN має містити 4–6 цифр і збігатися в обох полях' });
      return;
    }
    if (lock.enabled && !(await lock.checkPin(currentPin))) {
      notifications.show({ color: 'red', message: 'Поточний PIN-код неправильний' });
      return;
    }
    await lock.setPin(pin);
    setPin('');
    setConfirm('');
    setCurrentPin('');
    setChanging(false);
    notifications.show({ color: 'teal', message: 'PIN-код збережено. Застосунок блокуватиметься після бездіяльності.' });
  };

  const enableBiometric = async () => {
    try {
      await lock.enableBiometric();
      notifications.show({ color: 'teal', message: 'Біометричне розблокування увімкнено' });
    } catch {
      notifications.show({ color: 'red', message: 'Не вдалося зареєструвати біометрію на цьому пристрої' });
    }
  };

  if (!isCryptoAvailable()) {
    return (
      <Paper withBorder radius="md" p="lg">
        <Title order={4} mb="sm">
          Захист PIN-кодом
        </Title>
        <Alert color="orange">PIN-код і біометрія доступні лише через захищене з’єднання (HTTPS або localhost).</Alert>
      </Paper>
    );
  }

  return (
    <Paper withBorder radius="md" p="lg">
      <Group justify="space-between" mb="md">
        <Title order={4}>Захист доступу на цьому пристрої</Title>
        <Badge color={lock.enabled ? 'teal' : 'gray'} leftSection={<IconShieldLock size={12} />}>
          {lock.enabled ? 'увімкнено' : 'вимкнено'}
        </Badge>
      </Group>
      <Text size="sm" c="dimmed" mb="md">
        PIN-код захищає FinTrack на цьому пристрої. Після 5 невдалих спроб буде виконано вихід з акаунта.
      </Text>
      {(!lock.enabled || changing) && (
        <Stack gap="sm">
          {lock.enabled && <PinField label="Поточний PIN" length={lock.config?.pin.length ?? 4} value={currentPin} onChange={setCurrentPin} />}
          <PinField label="Новий PIN (4 цифри)" length={4} value={pin} onChange={setPin} />
          <PinField label="Повторіть PIN" length={4} value={confirm} onChange={setConfirm} />
          <Group>
            <Button leftSection={<IconLock size={16} />} onClick={() => void savePin()}>
              Зберегти PIN
            </Button>
            {changing && (
              <Button variant="default" onClick={() => setChanging(false)}>
                Скасувати
              </Button>
            )}
          </Group>
        </Stack>
      )}
      {lock.enabled && !changing && (
        <Stack gap="md">
          <Select
            label="Блокувати після бездіяльності"
            data={[
              { value: '1', label: '1 хвилина' },
              { value: '5', label: '5 хвилин' },
              { value: '15', label: '15 хвилин' },
              { value: '30', label: '30 хвилин' },
            ]}
            value={String(lock.config?.timeoutMinutes ?? 5)}
            onChange={(value) => value && lock.setTimeoutMinutes(Number(value))}
            allowDeselect={false}
          />
          {biometric.data ? (
            lock.config?.biometricCredentialId ? (
              <Group justify="space-between">
                <Text size="sm">Розблокування біометрією увімкнено</Text>
                <Button variant="subtle" color="red" size="xs" onClick={lock.disableBiometric}>
                  Вимкнути
                </Button>
              </Group>
            ) : (
              <Button variant="light" leftSection={<IconFingerprint size={18} />} onClick={() => void enableBiometric()}>
                Увімкнути відбиток / Face ID / Windows Hello
              </Button>
            )
          ) : (
            <Text size="xs" c="dimmed">
              Біометричний автентифікатор на цьому пристрої недоступний.
            </Text>
          )}
          <Group>
            <Button variant="default" onClick={() => setChanging(true)}>
              Змінити PIN
            </Button>
            <Button variant="subtle" color="red" onClick={lock.disable}>
              Вимкнути захист
            </Button>
            <Button variant="light" leftSection={<IconLock size={16} />} onClick={lock.lock}>
              Заблокувати зараз
            </Button>
          </Group>
        </Stack>
      )}
    </Paper>
  );
}

/** REQ-4.2: пристрої, на яких виконано вхід. */
function SessionsSection() {
  const { data } = useSessions();
  const revoke = useEntityMutation('sessions', (id: number) => userApi.revokeSession(id), { success: 'Сеанс завершено' });
  return (
    <Paper withBorder radius="md" p="lg">
      <Title order={4} mb={4}>
        Пристрої
      </Title>
      <Text size="sm" c="dimmed" mb="md">
        Дані синхронізуються між усіма пристроями в реальному часі.
      </Text>
      <Stack gap="sm">
        {(data ?? []).map((session) => {
          const DeviceIcon = /iOS|Android/.test(session.deviceName ?? '') ? IconDeviceMobile : IconDeviceDesktop;
          return (
            <Group key={session.id} justify="space-between" wrap="nowrap">
              <Group gap="sm" wrap="nowrap">
                <DeviceIcon size={22} color="var(--mantine-color-dimmed)" />
                <div>
                  <Group gap={6}>
                    <Text size="sm" fw={500}>
                      {session.deviceName ?? 'Невідомий пристрій'}
                    </Text>
                    {session.current && (
                      <Badge size="xs" color="teal">
                        цей пристрій
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed">
                    Остання активність: {formatDateTime(session.lastUsedAt)}
                  </Text>
                </div>
              </Group>
              {!session.current && (
                <Button size="compact-xs" variant="subtle" color="red" leftSection={<IconLogout size={14} />} onClick={() => revoke.mutate(session.id)}>
                  Завершити
                </Button>
              )}
            </Group>
          );
        })}
      </Stack>
    </Paper>
  );
}

/** REQ-4.3: експорт історії у CSV. */
function ExportSection() {
  const [period, setPeriod] = useState<Period>(() => periodFromPreset('all'));
  const [forExcel, setForExcel] = useState(false);
  const exportCsv = useAsyncAction(
    async () => {
      const range = period.preset === 'all' ? {} : { from: period.from, to: period.to };
      await saveResponse(dataApi.exportCsv({ ...range, delimiter: forExcel ? 'semicolon' : 'comma' }), 'fintrack-transactions.csv');
    },
    async (error) => {
      notifications.show({ color: 'red', message: await blobErrorMessage(error, 'Не вдалося експортувати дані') });
    },
  );
  return (
    <Paper withBorder radius="md" p="lg">
      <Title order={4} mb={4}>
        Експорт операцій
      </Title>
      <Text size="sm" c="dimmed" mb="md">
        Усі операції за обраний період в одному CSV-файлі — для Excel, резервної копії чи іншого застосунку.
      </Text>
      <Group gap="md" align="center">
        <PeriodSelect value={period} onChange={setPeriod} />
        <Checkbox label="Відкриватиму в Excel" checked={forExcel} onChange={(event) => setForExcel(event.currentTarget.checked)} />
        <Button leftSection={<IconDownload size={16} />} loading={exportCsv.loading} onClick={() => void exportCsv.run()}>
          Завантажити CSV
        </Button>
      </Group>
    </Paper>
  );
}

const STATUS_BADGE: Record<ImportRowStatus, { color: string; label: string }> = {
  OK: { color: 'teal', label: 'буде додано' },
  DUPLICATE: { color: 'gray', label: 'дублікат' },
  ERROR: { color: 'red', label: 'помилка' },
};

/** REQ-4.3: імпорт банківських виписок та історії інших застосунків з попереднім переглядом. */
function ImportSection() {
  const queryClient = useQueryClient();
  const { data: accounts } = useAccounts();
  const [file, setFile] = useState<File | null>(null);
  const [defaultAccountId, setDefaultAccountId] = useState<string | null>(null);
  const [createMissing, setCreateMissing] = useState(true);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [advanced, { toggle: toggleAdvanced }] = useDisclosure(false);
  const [preview, setPreview] = useState<ImportResult | null>(null);

  const importer = useAsyncAction(
    async (selected: File, dryRun: boolean) => {
      const result = await dataApi.importCsv(selected, {
        dryRun,
        createMissing,
        skipDuplicates,
        defaultAccountId: defaultAccountId ? Number(defaultAccountId) : null,
      });
      if (dryRun) {
        setPreview(result);
      } else {
        notifications.show({ color: 'teal', title: 'Імпорт завершено', message: `Додано операцій: ${result.imported}` });
        ['transactions', 'accounts', 'categories'].forEach((entity) => invalidateEntity(queryClient, entity));
        setPreview(null);
        setFile(null);
      }
    },
    (error) => {
      notifications.show({ color: 'red', message: errorMessage(error) });
    },
  );
  const run = (dryRun: boolean) => {
    if (file) {
      void importer.run(file, dryRun);
    }
  };
  const loading = importer.loading;

  return (
    <Paper withBorder radius="md" p="lg">
      <Title order={4} mb={4}>
        Імпорт з банку чи іншого застосунку
      </Title>
      <Text size="sm" c="dimmed" mb="md">
        Завантажте CSV-виписку з банку або файл з іншого застосунку. FinTrack сам розпізнає формат і спершу покаже, що саме буде додано.
      </Text>
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <FileInput
          label="Файл CSV"
          placeholder="Оберіть файл"
          accept=".csv,text/csv"
          leftSection={<IconFileImport size={16} />}
          value={file}
          onChange={(value) => {
            setFile(value);
            setPreview(null);
          }}
          clearable
        />
        <Select
          label="Рахунок за замовчуванням"
          description="Для файлів без колонки «Рахунок»"
          data={(accounts ?? []).filter((a) => !a.archived).map((a) => ({ value: String(a.id), label: a.name }))}
          value={defaultAccountId}
          onChange={(value) => {
            setDefaultAccountId(value);
            setPreview(null);
          }}
          clearable
        />
      </SimpleGrid>
      <Anchor component="button" type="button" size="sm" mt="sm" onClick={toggleAdvanced}>
        {advanced ? 'Сховати додаткові параметри' : 'Додаткові параметри'}
      </Anchor>
      <Collapse in={advanced}>
        <Stack gap={6} mt="xs">
          <Checkbox label="Створювати відсутні рахунки й категорії" checked={createMissing} onChange={(e) => setCreateMissing(e.currentTarget.checked)} />
          <Checkbox label="Пропускати дублікати" checked={skipDuplicates} onChange={(e) => setSkipDuplicates(e.currentTarget.checked)} />
        </Stack>
      </Collapse>
      <Group mt="md">
        <Button variant="light" disabled={!file} loading={loading && !preview} onClick={() => run(true)}>
          Перевірити файл
        </Button>
        {preview && (
          <Button disabled={preview.validRows === 0} loading={loading} onClick={() => run(false)}>
            Імпортувати {preview.validRows} операцій
          </Button>
        )}
      </Group>

      {preview && (
        <Stack mt="md" gap="sm">
          <Alert color={preview.errorRows > 0 ? 'orange' : 'teal'}>
            Рядків у файлі: {preview.totalRows} · буде додано: <b>{preview.validRows}</b> · дублікатів: {preview.duplicateRows} · з
            помилками: {preview.errorRows}.
            {preview.needsDefaultAccount && (
              <Text size="xs" mt={4} fw={600}>
                У файлі немає колонки рахунку — оберіть рахунок за замовчуванням.
              </Text>
            )}
            {(preview.newAccounts.length > 0 || preview.newCategories.length > 0) && (
              <Text size="xs" mt={4}>
                Буде створено: {[...preview.newAccounts.map((a) => `рахунок «${a}»`), ...preview.newCategories.map((c) => `категорію «${c}»`)].join(', ')}
              </Text>
            )}
          </Alert>
          <ScrollArea h={320}>
            <Table striped verticalSpacing={4} fz="sm" miw={760}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Рядок</Table.Th>
                  <Table.Th>Дата</Table.Th>
                  <Table.Th>Тип</Table.Th>
                  <Table.Th>Сума</Table.Th>
                  <Table.Th>Рахунок</Table.Th>
                  <Table.Th>Категорія</Table.Th>
                  <Table.Th>Нотатка</Table.Th>
                  <Table.Th>Статус</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {preview.preview.map((row) => (
                  <Table.Tr key={row.line}>
                    <Table.Td>{row.line}</Table.Td>
                    <Table.Td>{formatDate(row.date)}</Table.Td>
                    <Table.Td>{row.type ? TYPE_LABELS[row.type] : '—'}</Table.Td>
                    <Table.Td>{row.amount != null ? formatMoney(row.amount) : '—'}</Table.Td>
                    <Table.Td>{row.account ?? '—'}</Table.Td>
                    <Table.Td>{[row.category, row.subcategory].filter(Boolean).join(' › ') || '—'}</Table.Td>
                    <Table.Td>{row.note}</Table.Td>
                    <Table.Td>
                      <Badge size="xs" color={STATUS_BADGE[row.status].color} variant="light">
                        {STATUS_BADGE[row.status].label}
                      </Badge>
                      {row.message && (
                        <Text size="xs" c="dimmed">
                          {row.message}
                        </Text>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Stack>
      )}
    </Paper>
  );
}
