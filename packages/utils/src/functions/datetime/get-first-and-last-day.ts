const getBillingDay = (year: number, month: number, day: number) => {
  const monthEnd = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(day, monthEnd));
};

export const getFirstAndLastDay = (day: number) => {
  const today = new Date();
  const currentMonth = today.getMonth();
  const currentYear = today.getFullYear();
  const thisMonth = getBillingDay(currentYear, currentMonth, day);
  const renewsThisMonth = today < thisMonth;
  const firstDay = renewsThisMonth
    ? getBillingDay(currentYear, currentMonth - 1, day)
    : thisMonth;
  const nextBillingDay = renewsThisMonth
    ? thisMonth
    : getBillingDay(currentYear, currentMonth + 1, day);

  nextBillingDay.setDate(nextBillingDay.getDate() - 1);

  return { firstDay, lastDay: nextBillingDay };
};
