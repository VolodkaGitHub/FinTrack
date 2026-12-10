import { Button, Group, List, Modal, NumberInput, Select, Stack, Stepper, Text, ThemeIcon, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBell, IconCheck, IconFileImport, IconPlus } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { accountsApi, budgetsApi, userApi } from '../api/endpoints';
import { invalidateEntity, useLookups } from '../api/hooks';
import type { Account, User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { CURRENCIES } from '../utils/format';

const LAST_STEP = 3;

/**
 * Онбординг нового користувача: валюта, поточні залишки на рахунках і перший бюджет.
 * Показується, доки майстер не завершено або не пропущено (прапорець зберігається на сервері).
 */
export function OnboardingWizard({ user }: { user: User }) {
  const { setUser } = useAuth();
  const queryClient = useQueryClient();
  const { accounts, categories } = useLookups();
  const [step, setStep] = useState(0);
  const [currency, setCurrency] = useState(user.currency);
  const [balances, setBalances] = useState<Record<number, number | string>>({});
  const [budgetCategoryId, setBudgetCategoryId] = useState<string | null>(null);
  const [budgetAmount, setBudgetAmount] = useState<number | string>('');

  const activeAccounts = accounts.filter((a) => !a.archived);
  const expenseCategories = categories.filter((c) => c.type === 'EXPENSE' && c.parentId === null);
  const suggestedCategory = expenseCategories.find((c) => c.name === 'Продукти') ?? expenseCategories[0];
  const selectedCategoryId = budgetCategoryId ?? (suggestedCategory ? String(suggestedCategory.id) : null);

  const saveStep = async () => {
    if (step === 0 && currency !== user.currency) {
      setUser({ ...(await userApi.update({ displayName: user.displayName, currency })), onboardingCompleted: false });
    }
    if (step === 1) {
      await Promise.all(activeAccounts.filter((a) => changedBalance(a, balances[a.id])).map((a) => updateBalance(a, Number(balances[a.id]))));
      invalidateEntity(queryClient, 'accounts');
    }
    if (step === 2 && selectedCategoryId && Number(budgetAmount) > 0) {
      await budgetsApi.create({ categoryId: Number(selectedCategoryId), amount: Number(budgetAmount), rollover: false, alertThreshold: 80 });
      invalidateEntity(queryClient, 'budgets');
    }
    setStep((current) => current + 1);
  };

  const finish = async () => {
    setUser(await userApi.completeOnboarding());
    ['accounts', 'budgets', 'transactions'].forEach((entity) => invalidateEntity(queryClient, entity));
  };

  const showError = (error: unknown) => {
    notifications.show({ color: 'red', title: 'Не вдалося зберегти', message: errorMessage(error) });
  };
  const next = useAsyncAction(saveStep, showError);
  const complete = useAsyncAction(finish, showError);

  return (
    <Modal
      opened
      onClose={() => undefined}
      withCloseButton={false}
      closeOnClickOutside={false}
      closeOnEscape={false}
      size="lg"
      radius="md"
      title="Знайомство з FinTrack"
    >
      <Stepper active={step} size="sm" mb="lg" allowNextStepsSelect={false}>
        <Stepper.Step label="Вітаємо" />
        <Stepper.Step label="Рахунки" />
        <Stepper.Step label="Бюджет" />
        <Stepper.Step label="Готово" />
      </Stepper>

      {step === 0 && (
        <Stack>
          <Title order={3}>Вітаємо, {user.displayName}!</Title>
          <Text>
            FinTrack допоможе бачити, куди йдуть гроші, триматися бюджету й не забувати про регулярні платежі. Налаштуймо облік за
            хвилину — кожен крок можна пропустити.
          </Text>
          <Select label="Валюта обліку" data={CURRENCIES} value={currency} onChange={(value) => value && setCurrency(value)} allowDeselect={false} />
        </Stack>
      )}

      {step === 1 && (
        <Stack>
          <Text>Скільки грошей зараз на кожному рахунку? Від цих сум FinTrack рахуватиме баланс.</Text>
          {activeAccounts.map((account) => (
            <NumberInput
              key={account.id}
              label={account.name}
              value={balances[account.id] ?? account.initialBalance}
              onChange={(value) => setBalances((current) => ({ ...current, [account.id]: value }))}
              min={0}
              decimalScale={2}
              thousandSeparator=" "
              decimalSeparator=","
              hideControls
            />
          ))}
          <Text size="sm" c="dimmed">
            Інші рахунки, наприклад накопичення, можна додати пізніше в розділі «Рахунки».
          </Text>
        </Stack>
      )}

      {step === 2 && (
        <Stack>
          <Text>Оберіть категорію, витрати на яку хочете контролювати, і ліміт на місяць. Коли витратите 80 %, FinTrack попередить.</Text>
          <Select
            label="Категорія"
            data={expenseCategories.map((c) => ({ value: String(c.id), label: c.name }))}
            value={selectedCategoryId}
            onChange={setBudgetCategoryId}
            allowDeselect={false}
          />
          <NumberInput
            label="Ліміт на місяць"
            placeholder="Наприклад, 8 000"
            value={budgetAmount}
            onChange={setBudgetAmount}
            min={0}
            decimalScale={2}
            thousandSeparator=" "
            decimalSeparator=","
            hideControls
          />
          <Text size="sm" c="dimmed">
            Залиште поле порожнім, якщо бюджет поки не потрібен.
          </Text>
        </Stack>
      )}

      {step === LAST_STEP && (
        <Stack align="center" ta="center">
          <ThemeIcon size={56} radius="xl" color="teal" variant="light">
            <IconCheck size={30} />
          </ThemeIcon>
          <Title order={3}>Усе готово!</Title>
          <List spacing="sm" ta="left" center>
            <List.Item icon={<ThemeIcon size={26} radius="xl" variant="light"><IconPlus size={15} /></ThemeIcon>}>
              Додавайте доходи й витрати кнопкою «Операція» вгорі екрана.
            </List.Item>
            <List.Item icon={<ThemeIcon size={26} radius="xl" variant="light"><IconBell size={15} /></ThemeIcon>}>
              Дзвіночок покаже, коли бюджет майже вичерпано або час сплатити регулярний платіж.
            </List.Item>
            <List.Item icon={<ThemeIcon size={26} radius="xl" variant="light"><IconFileImport size={15} /></ThemeIcon>}>
              Історію з банку можна завантажити в «Налаштування → Дані».
            </List.Item>
          </List>
        </Stack>
      )}

      <Group justify="space-between" mt="xl">
        {step < LAST_STEP ? (
          <Button variant="subtle" color="gray" onClick={() => void complete.run()} disabled={next.loading} loading={complete.loading}>
            Пропустити
          </Button>
        ) : (
          <span />
        )}
        <Group gap="xs">
          {step > 0 && step < LAST_STEP && (
            <Button variant="default" onClick={() => setStep((current) => current - 1)} disabled={next.loading}>
              Назад
            </Button>
          )}
          {step < LAST_STEP ? (
            <Button onClick={() => void next.run()} loading={next.loading}>
              Далі
            </Button>
          ) : (
            <Button onClick={() => void complete.run()} loading={complete.loading}>
              Почати користуватися
            </Button>
          )}
        </Group>
      </Group>
    </Modal>
  );
}

function changedBalance(account: Account, value: number | string | undefined): boolean {
  return value !== undefined && value !== '' && Number(value) !== account.initialBalance;
}

function updateBalance(account: Account, initialBalance: number) {
  return accountsApi.update(account.id, {
    name: account.name,
    type: account.type,
    initialBalance,
    color: account.color,
    archived: account.archived,
    version: account.version,
  });
}
