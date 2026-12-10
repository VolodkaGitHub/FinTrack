import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../api/types';
import { endpoints } from '../test/apiMock';
import * as fx from '../test/fixtures';
import { renderWithProviders } from '../test/render';
import { OnboardingWizard } from './OnboardingWizard';

const { setUser } = vi.hoisted(() => ({ setUser: vi.fn() }));

vi.mock('../api/endpoints', async () => (await import('../test/apiMock')).endpoints);
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ setUser }), useCurrency: () => 'UAH' }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

const newUser: User = { ...fx.user, onboardingCompleted: false };
const lookups: Array<[string[], unknown]> = [
  [['accounts'], fx.accounts],
  [['categories'], fx.categories],
];

describe('OnboardingWizard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('налаштовує валюту, залишки й перший бюджет і завершує знайомство', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OnboardingWizard user={newUser} />, { queryData: lookups });
    expect(screen.getByText('Вітаємо, Олена!')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Валюта обліку', { selector: 'input' }));
    await user.click(screen.getByRole('option', { name: 'EUR — євро (€)' }));
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(endpoints.userApi.update).toHaveBeenCalledWith({ displayName: 'Олена', currency: 'EUR' }));
    expect(setUser).toHaveBeenCalledWith(expect.objectContaining({ currency: 'EUR', onboardingCompleted: false }));

    // архівні рахунки не показуються
    const cash = await screen.findByLabelText('Готівка');
    expect(screen.queryByLabelText('Стара картка')).toBeNull();
    await user.clear(cash);
    await user.type(cash, '1500');
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(endpoints.accountsApi.update).toHaveBeenCalledTimes(1));
    expect(endpoints.accountsApi.update.mock.calls[0]).toEqual([
      1,
      expect.objectContaining({ name: 'Готівка', initialBalance: 1500, version: fx.accounts[0].version }),
    ]);

    // за замовчуванням запропоновано «Продукти»
    expect(await screen.findByLabelText('Категорія', { selector: 'input' })).toHaveValue('Продукти');
    await user.type(screen.getByLabelText('Ліміт на місяць'), '8000');
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() =>
      expect(endpoints.budgetsApi.create).toHaveBeenCalledWith({ categoryId: 10, amount: 8000, rollover: false, alertThreshold: 80 }),
    );

    expect(await screen.findByText('Усе готово!')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Почати користуватися' }));
    await waitFor(() => expect(endpoints.userApi.completeOnboarding).toHaveBeenCalled());
    expect(setUser).toHaveBeenLastCalledWith(expect.objectContaining({ onboardingCompleted: true }));
  });

  it('дозволяє пропустити кроки без змін і повернутися назад', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OnboardingWizard user={newUser} />, { queryData: lookups });

    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await screen.findByLabelText('Готівка');
    expect(endpoints.userApi.update).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Вітаємо, Олена!')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Пропустити' }));
    await waitFor(() => expect(endpoints.userApi.completeOnboarding).toHaveBeenCalled());
    expect(endpoints.accountsApi.update).not.toHaveBeenCalled();
    expect(endpoints.budgetsApi.create).not.toHaveBeenCalled();
  });

  it('пропонує першу категорію витрат, якщо «Продуктів» немає, і не створює бюджет без категорії', async () => {
    const user = userEvent.setup();
    const withoutGroceries = fx.categories.filter((c) => c.name !== 'Продукти' && c.parentId !== 10);
    const firstExpense = withoutGroceries.find((c) => c.type === 'EXPENSE' && c.parentId === null)!;
    const { unmount } = renderWithProviders(<OnboardingWizard user={newUser} />, {
      queryData: [lookups[0], [['categories'], withoutGroceries]],
    });
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await user.click(await screen.findByRole('button', { name: 'Далі' }));
    expect(await screen.findByLabelText('Категорія', { selector: 'input' })).toHaveValue(firstExpense.name);
    unmount();

    // лише категорії доходів: обрати нічого, тож бюджет не створюється навіть із введеним лімітом
    const incomeOnly = fx.categories.filter((c) => c.type === 'INCOME');
    renderWithProviders(<OnboardingWizard user={newUser} />, { queryData: [lookups[0], [['categories'], incomeOnly]] });
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await user.click(await screen.findByRole('button', { name: 'Далі' }));
    expect(await screen.findByLabelText('Категорія', { selector: 'input' })).toHaveValue('');
    await user.type(screen.getByLabelText('Ліміт на місяць'), '5000');
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    expect(await screen.findByText('Усе готово!')).toBeInTheDocument();
    expect(endpoints.budgetsApi.create).not.toHaveBeenCalled();
  });

  it('показує помилку збереження і лишається на кроці', async () => {
    const { notifications } = await import('@mantine/notifications');
    const user = userEvent.setup();
    endpoints.userApi.update.mockRejectedValueOnce(new Error('offline'));
    renderWithProviders(<OnboardingWizard user={newUser} />, { queryData: lookups });

    await user.click(screen.getByLabelText('Валюта обліку', { selector: 'input' }));
    await user.click(screen.getByRole('option', { name: 'USD — долар США ($)' }));
    await user.click(screen.getByRole('button', { name: 'Далі' }));
    await waitFor(() => expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ color: 'red' })));
    expect(screen.getByText('Вітаємо, Олена!')).toBeInTheDocument();
  });
});
