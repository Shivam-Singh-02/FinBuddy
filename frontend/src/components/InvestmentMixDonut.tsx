import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import type { Investment } from "../api/types";
import { formatCurrency } from "../utils/format";

const COLORS = ["#168b79", "#d19a4d", "#7385a2", "#8f78b3", "#d47f72", "#4c9ab2", "#9ba96a"];

export function InvestmentMixDonut({ investments }: { investments: Investment[] }) {
  const totalsByCategory = investments.reduce<Record<string, number>>((totals, investment) => {
    const value = investment.latest_current_value ?? 0;
    if (value > 0) totals[investment.category] = (totals[investment.category] ?? 0) + value;
    return totals;
  }, {});
  const data = Object.entries(totalsByCategory)
    .map(([category, value]) => ({ category, value: Number(value.toFixed(2)) }))
    .sort((left, right) => right.value - left.value);
  const total = data.reduce((sum, item) => sum + item.value, 0);

  if (!data.length) {
    return <div className="investment-mix-empty"><span className="empty-state-icon" aria-hidden="true">◌</span><strong>No investment values yet</strong><span>Add a valuation snapshot to see your investment mix.</span></div>;
  }

  return (
    <div className="investment-mix-layout">
      <div className="investment-donut-wrap">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="category" cx="50%" cy="50%" innerRadius="67%" outerRadius="92%" paddingAngle={data.length > 1 ? 2 : 0} stroke="none">
              {data.map((item, index) => <Cell key={item.category} fill={COLORS[index % COLORS.length]} />)}
            </Pie>
            <Tooltip formatter={(value: number, name: string) => [formatCurrency(value), name]} contentStyle={{ borderRadius: 10, border: "1px solid #e1e9e8", background: "#fff", color: "#203540", boxShadow: "0 8px 24px rgba(30, 54, 68, .10)", fontSize: 12 }} />
          </PieChart>
        </ResponsiveContainer>
        <div className="investment-donut-total"><strong>{formatCurrency(total)}</strong><span>Total value</span></div>
      </div>
      <div className="investment-mix-legend" aria-label="Investment values by category">
        {data.map((item, index) => <div className="investment-mix-legend-row" key={item.category}>
          <i style={{ backgroundColor: COLORS[index % COLORS.length] }} aria-hidden="true" />
          <span title={item.category}>{item.category}</span>
          <strong>{formatCurrency(item.value)}</strong>
        </div>)}
      </div>
    </div>
  );
}
