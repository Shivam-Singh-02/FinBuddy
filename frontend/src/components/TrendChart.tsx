import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { DashboardTrend, Period } from "../api/types";
import { formatCurrency } from "../utils/format";


export function TrendChart({ trend, period, onPeriodChange }: { trend: DashboardTrend; period: Period; onPeriodChange: (period: Period) => void }) {
  return (
    <section className="chart-panel overview-trend-panel">
      <div className="panel-heading chart-panel-heading">
        <div>
          <span className="eyebrow">Portfolio trend</span>
          <h2>Net worth over time</h2>
          <p>Balances and investment values across each period</p>
        </div>
        <div className="trend-period-switch" role="group" aria-label="Trend period">
          <button type="button" className={period === "weekly" ? "is-active" : ""} onClick={() => onPeriodChange("weekly")}>Week</button>
          <button type="button" className={period === "monthly" ? "is-active" : ""} onClick={() => onPeriodChange("monthly")}>Month</button>
        </div>
      </div>
      <div className="chart-wrap overview-chart-wrap">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={trend.points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="netWorthFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#168b79" stopOpacity={0.20} />
                <stop offset="95%" stopColor="#168b79" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id="investmentsFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#d19a4d" stopOpacity={0.16} />
                <stop offset="95%" stopColor="#d19a4d" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id="cashFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#7385a2" stopOpacity={0.14} />
                <stop offset="95%" stopColor="#7385a2" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#e9eeee" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "#7d8a90", fontSize: 11 }} dy={8} />
            <YAxis
              tickFormatter={(value: number) =>
                new Intl.NumberFormat("en-IN", {
                  notation: "compact",
                  compactDisplay: "short",
                }).format(value)
              }
              tickLine={false}
              axisLine={false}
              tick={{ fill: "#7d8a90", fontSize: 11 }}
              width={50}
            />
            <Tooltip
              formatter={(value: number) => formatCurrency(value)}
              contentStyle={{
                borderRadius: 10,
                border: "1px solid #e1e9e8",
                background: "#ffffff",
                color: "#203540",
                boxShadow: "0 8px 24px rgba(30, 54, 68, .10)",
              }}
            />
            <Legend verticalAlign="top" align="right" height={32} iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 11, color: "#71818a" }} />
            <Area
              type="monotone"
              dataKey="net_worth"
              stroke="#168b79"
              fill="url(#netWorthFill)"
              strokeWidth={3}
              name="Net worth"
            />
            <Area
              type="monotone"
              dataKey="investment_current_total"
              stroke="#d19a4d"
              fill="url(#investmentsFill)"
              strokeWidth={2}
              name="Investments"
            />
            <Area
              type="monotone"
              dataKey="cash_total"
              stroke="#7385a2"
              fill="url(#cashFill)"
              strokeWidth={2}
              name="Cash accounts"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

