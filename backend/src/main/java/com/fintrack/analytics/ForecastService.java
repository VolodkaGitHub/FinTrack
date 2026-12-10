package com.fintrack.analytics;

import com.fintrack.analytics.AnalyticsDtos.ForecastDto;
import com.fintrack.analytics.AnalyticsDtos.ForecastPoint;
import com.fintrack.operations.account.BalanceService;
import com.fintrack.operations.recurring.RecurringDtos.UpcomingPayment;
import com.fintrack.operations.recurring.RecurringService;
import com.fintrack.operations.transaction.TransactionRepository;
import com.fintrack.operations.transaction.TransactionRepository.DailyTotal;
import com.fintrack.operations.transaction.TransactionType;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * REQ-3.4: прогноз залишку коштів до кінця місяця.
 * <pre>
 * кінцевий баланс = поточний баланс
 *                 + заплановані (внесені наперед) операції місяця
 *                 + очікувані регулярні доходи − регулярні витрати
 *                 − середньоденні змінні витрати × днів до кінця місяця
 * </pre>
 * Середньоденні витрати рахуються без регулярних платежів (щоб не дублювати їх) і зважено поєднують
 * поточний місяць з історією попередніх трьох: на початку місяця більшу вагу має історія, наприкінці — поточна динаміка.
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class ForecastService {

    private static final int HISTORY_MONTHS = 3;

    private final TransactionRepository transactions;
    private final BalanceService balances;
    private final RecurringService recurring;
    private final Clock clock;

    public ForecastDto forecast(Long userId) {
        LocalDate today = LocalDate.now(clock);
        YearMonth month = YearMonth.from(today);
        LocalDate end = month.atEndOfMonth();
        int daysInMonth = month.lengthOfMonth();
        int elapsed = today.getDayOfMonth();
        int left = daysInMonth - elapsed;

        BigDecimal balanceToday = balances.totalBalance(userId, today);
        MonthTotals totals = monthTotals(userId, month.atDay(1), end, today);
        RecurringOutlook outlook = recurringOutlook(userId, today, end);
        BigDecimal dailyRate = averageDailyExpense(userId, month, today, elapsed, daysInMonth);

        BigDecimal variableProjection = dailyRate.multiply(BigDecimal.valueOf(left)).setScale(2, RoundingMode.HALF_UP);
        BigDecimal projectedEnd = balanceToday.add(totals.plannedIncome).subtract(totals.plannedExpense)
                .add(outlook.income).subtract(outlook.expense).subtract(variableProjection);

        return new ForecastDto(today, end, daysInMonth, elapsed, left, balanceToday, totals.incomeToDate, totals.expenseToDate,
                dailyRate, totals.plannedIncome, totals.plannedExpense, outlook.income, outlook.expense,
                totals.incomeToDate.add(totals.plannedIncome).add(outlook.income),
                totals.expenseToDate.add(totals.plannedExpense).add(outlook.expense).add(variableProjection),
                projectedEnd.setScale(2, RoundingMode.HALF_UP), outlook.payments,
                series(month, today, balanceToday, totals, outlook, dailyRate));
    }

    private MonthTotals monthTotals(Long userId, LocalDate start, LocalDate end, LocalDate today) {
        MonthTotals totals = new MonthTotals();
        for (DailyTotal row : transactions.sumByDay(userId, TransactionType.TRANSFER, start, end)) {
            totals.add(row.getOccurredOn(), row.getTxType() == TransactionType.INCOME, row.getTotal(), today);
        }
        return totals;
    }

    private RecurringOutlook recurringOutlook(Long userId, LocalDate today, LocalDate end) {
        List<UpcomingPayment> upcoming = today.isBefore(end) ? recurring.upcoming(userId, today.plusDays(1), end) : List.of();
        RecurringOutlook outlook = new RecurringOutlook(upcoming);
        for (UpcomingPayment payment : upcoming) {
            // прострочений ручний платіж очікується найближчого дня
            LocalDate date = payment.date().isAfter(today) ? payment.date() : today.plusDays(1);
            outlook.add(date, payment.type() == TransactionType.INCOME, payment.amount());
        }
        return outlook;
    }

    /** Фактичний баланс по днях до сьогодні та прогнозований — після. */
    private static List<ForecastPoint> series(YearMonth month, LocalDate today, BigDecimal balanceToday,
                                              MonthTotals totals, RecurringOutlook outlook, BigDecimal dailyRate) {
        List<ForecastPoint> series = new ArrayList<>();
        BigDecimal running = balanceToday.subtract(totals.incomeToDate.subtract(totals.expenseToDate));
        BigDecimal projected = balanceToday;
        for (int day = 1; day <= month.lengthOfMonth(); day++) {
            LocalDate date = month.atDay(day);
            BigDecimal net = totals.netByDay.getOrDefault(date, BigDecimal.ZERO);
            if (!date.isAfter(today)) {
                running = running.add(net);
                series.add(new ForecastPoint(date, running, date.equals(today) ? running : null));
            } else {
                projected = projected.add(net).add(outlook.netByDay.getOrDefault(date, BigDecimal.ZERO)).subtract(dailyRate);
                series.add(new ForecastPoint(date, null, projected.setScale(2, RoundingMode.HALF_UP)));
            }
        }
        return series;
    }

    private BigDecimal averageDailyExpense(Long userId, YearMonth month, LocalDate today, int elapsed, int daysInMonth) {
        LocalDate start = month.atDay(1);
        BigDecimal currentRate = nz(transactions.sumNonRecurring(userId, TransactionType.EXPENSE, start, today))
                .divide(BigDecimal.valueOf(elapsed), 2, RoundingMode.HALF_UP);
        LocalDate first = transactions.firstDate(userId);
        if (first == null || !first.isBefore(start)) {
            return currentRate;
        }
        LocalDate historyStart = month.minusMonths(HISTORY_MONTHS).atDay(1);
        if (first.isAfter(historyStart)) {
            historyStart = first;
        }
        LocalDate historyEnd = start.minusDays(1);
        long historyDays = ChronoUnit.DAYS.between(historyStart, historyEnd) + 1;
        BigDecimal historyRate = nz(transactions.sumNonRecurring(userId, TransactionType.EXPENSE, historyStart, historyEnd))
                .divide(BigDecimal.valueOf(historyDays), 2, RoundingMode.HALF_UP);
        BigDecimal weight = BigDecimal.valueOf(elapsed).divide(BigDecimal.valueOf(daysInMonth), 4, RoundingMode.HALF_UP);
        return currentRate.multiply(weight)
                .add(historyRate.multiply(BigDecimal.ONE.subtract(weight)))
                .setScale(2, RoundingMode.HALF_UP);
    }

    private static BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    /** Операції поточного місяця: уже проведені (до сьогодні включно) та внесені наперед. */
    private static final class MonthTotals {
        private final Map<LocalDate, BigDecimal> netByDay = new HashMap<>();
        private BigDecimal incomeToDate = BigDecimal.ZERO;
        private BigDecimal expenseToDate = BigDecimal.ZERO;
        private BigDecimal plannedIncome = BigDecimal.ZERO;
        private BigDecimal plannedExpense = BigDecimal.ZERO;

        void add(LocalDate date, boolean income, BigDecimal amount, LocalDate today) {
            netByDay.merge(date, income ? amount : amount.negate(), BigDecimal::add);
            boolean past = !date.isAfter(today);
            if (income && past) {
                incomeToDate = incomeToDate.add(amount);
            } else if (income) {
                plannedIncome = plannedIncome.add(amount);
            } else if (past) {
                expenseToDate = expenseToDate.add(amount);
            } else {
                plannedExpense = plannedExpense.add(amount);
            }
        }
    }

    /** Регулярні платежі, очікувані до кінця місяця. */
    private static final class RecurringOutlook {
        private final List<UpcomingPayment> payments;
        private final Map<LocalDate, BigDecimal> netByDay = new HashMap<>();
        private BigDecimal income = BigDecimal.ZERO;
        private BigDecimal expense = BigDecimal.ZERO;

        RecurringOutlook(List<UpcomingPayment> payments) {
            this.payments = payments;
        }

        void add(LocalDate date, boolean isIncome, BigDecimal amount) {
            netByDay.merge(date, isIncome ? amount : amount.negate(), BigDecimal::add);
            if (isIncome) {
                income = income.add(amount);
            } else {
                expense = expense.add(amount);
            }
        }
    }
}
