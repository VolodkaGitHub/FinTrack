/**
 * Модель «Пентагон», рівень L3 — глобальні інтеграційні тести.
 *
 * Запускаються конвеєром у середовищах DEV, TEST і PRE-PROD проти стеку, піднятого
 * з ОПУБЛІКОВАНИХ образів GHCR (той самий артефакт, що потім піде в PROD):
 * nginx → Spring Boot → PostgreSQL (міграції Flyway) → Mailpit.
 * На відміну від L2 (MockMvc + H2 у межах mvn verify) тут нічого не емулюється.
 */
import { expect, test } from '@playwright/test';
import { authHeaders, findId, registerUser } from '../tests/helpers';

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

test.describe('L3 · глобальна інтеграція', () => {
  test('nginx віддає SPA, а маршрути клієнта повертають index.html', async ({ request }) => {
    for (const path of ['/', '/budgets']) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
      expect(await res.text()).toContain('<div id="root">');
    }
  });

  test('nginx працює зі своєю конфігурацією: healthz і заголовки безпеки', async ({ request }) => {
    const res = await request.get('/healthz');
    expect(await res.text()).toBe('ok');
    const page = await request.get('/');
    expect(page.headers()['x-frame-options']).toBe('DENY');
    expect(page.headers()['x-content-type-options']).toBe('nosniff');
  });

  test('запит до API без токена відхиляє Spring Security за проксі (401)', async ({ request }) => {
    expect((await request.get('/api/budgets')).status()).toBe(401);
  });

  test('реєстрація: лист через SMTP у Mailpit, підтвердження і профіль', async ({ request }) => {
    const account = await registerUser(request);
    const me = await request.get('/api/users/me', { headers: authHeaders(account) });
    expect(me.status()).toBe(200);
    const body = await me.json();
    expect(body.email).toBe(account.email);
    expect(body.emailVerified).toBe(true);
  });

  test('схема БД (Flyway) і стандартні дані нового користувача на місці', async ({ request }) => {
    const account = await registerUser(request);
    for (const name of ['Готівка', 'Банківська картка']) {
      expect(await findId(request, account, '/api/accounts', name)).toBeGreaterThan(0);
    }
    for (const name of ['Продукти', 'Супермаркет', 'Зарплата']) {
      expect(await findId(request, account, '/api/categories', name)).toBeGreaterThan(0);
    }
  });

  test('операція зберігається в PostgreSQL і змінює баланс рахунку', async ({ request }) => {
    const account = await registerUser(request);
    const headers = authHeaders(account);
    const card = await findId(request, account, '/api/accounts', 'Банківська картка');
    const groceries = await findId(request, account, '/api/categories', 'Супермаркет');
    const balance = async () =>
      ((await (await request.get('/api/accounts', { headers })).json()) as Array<{ id: number; balance: number }>)
        .find((a) => a.id === card)!.balance;

    const before = await balance();
    const created = await request.post('/api/transactions', {
      headers,
      data: { type: 'EXPENSE', amount: 250, date: today(), accountId: card, categoryId: groceries, note: 'L3' },
    });
    expect(created.status()).toBe(201);
    expect(await balance()).toBeCloseTo(before - 250, 2);
  });

  test('ліміт бюджету і сповіщення працюють через усі шари середовища', async ({ request }) => {
    const account = await registerUser(request);
    const headers = authHeaders(account);
    const card = await findId(request, account, '/api/accounts', 'Банківська картка');
    const groceries = await findId(request, account, '/api/categories', 'Продукти');
    const supermarket = await findId(request, account, '/api/categories', 'Супермаркет');

    const budget = await request.post('/api/budgets', {
      headers,
      data: { categoryId: groceries, amount: 1000, rollover: false, alertThreshold: 80 },
    });
    expect(budget.status()).toBe(201);
    await request.post('/api/transactions', {
      headers,
      data: { type: 'EXPENSE', amount: 900, date: today(), accountId: card, categoryId: supermarket },
    });

    const budgets = (await (await request.get('/api/budgets', { headers })).json()) as Array<{ state: string }>;
    expect(budgets[0].state).toBe('WARNING');
    const notifications = await (await request.get('/api/notifications', { headers })).json();
    expect(notifications.items.map((n: { type: string }) => n.type)).toContain('BUDGET_WARNING');
  });
});
