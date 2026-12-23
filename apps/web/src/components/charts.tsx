import { Button, Card, CardHeader, Table, Td, Th } from '@talentflow/ui';
import { useState, type ReactElement, type ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const axis = { stroke: 'var(--line-strong)', tick: { fill: 'var(--muted)', fontSize: 12 }, tickLine: false } as const;
const tooltip = {
  contentStyle: {
    background: 'var(--surface)',
    border: '1px solid var(--line)',
    borderRadius: 6,
    color: 'var(--ink)',
    fontSize: 13,
  },
  labelStyle: { color: 'var(--ink)', fontWeight: 600 },
  itemStyle: { color: 'var(--ink)' },
  cursor: { fill: 'var(--sunken)' },
} as const;
export interface Column {
  key: string;
  label: string;
}
export type Row = Record<string, string | number | null>;

/** Every chart has the same numbers as a table one click away, for people who cannot or prefer not to read the drawing. */
export function ChartCard({
  title,
  description,
  rows,
  columns,
  children,
  className,
  empty,
}: {
  title: string;
  description?: ReactNode;
  rows: Row[];
  columns: Column[];
  children: ReactElement;
  className?: string;
  empty?: string;
}) {
  const [table, setTable] = useState(false);
  return (
    <Card className={className}>
      <CardHeader
        title={title}
        description={description}
        action={
          rows.length > 0 && (
            <Button size="sm" variant="ghost" aria-pressed={table} onClick={() => setTable(!table)}>
              {table ? 'Show chart' : 'Show table'}
            </Button>
          )
        }
      />
      {rows.length === 0 ? (
        <p className="px-5 pb-6 text-sm text-muted">{empty ?? 'No data for these filters.'}</p>
      ) : table ? (
        <div className="max-h-80 overflow-y-auto">
          <Table label={title}>
            <thead>
              <tr>
                {columns.map((c, i) => (
                  <Th key={c.key} className={i ? 'text-right' : undefined}>
                    {c.label}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  {columns.map((c, i) => (
                    <Td key={c.key} className={i ? 'text-right' : undefined}>
                      {r[c.key] ?? 'n/a'}
                    </Td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      ) : (
        <div className="px-3 pb-4" role="img" aria-label={`${title}. Use the table button for the values.`}>
          {children}
        </div>
      )}
    </Card>
  );
}
export const TrendLine = ({
  rows,
  x,
  y,
  label,
  unit,
}: {
  rows: Row[];
  x: string;
  y: string;
  label: string;
  unit?: string;
}) => (
  <ResponsiveContainer width="100%" height={240}>
    <LineChart data={rows} margin={{ top: 12, right: 16, left: -12, bottom: 0 }}>
      <CartesianGrid stroke="var(--line)" vertical={false} />
      <XAxis dataKey={x} {...axis} minTickGap={32} />
      <YAxis {...axis} axisLine={false} allowDecimals={false} />
      <Tooltip
        {...tooltip}
        cursor={{ stroke: 'var(--line-strong)' }}
        formatter={(v) => [`${String(v)}${unit ?? ''}`, label]}
      />
      <Line
        type="linear"
        dataKey={y}
        name={label}
        stroke="var(--chart-1)"
        strokeWidth={2}
        dot={rows.length < 20 ? { r: 4, fill: 'var(--chart-1)', stroke: 'var(--surface)', strokeWidth: 2 } : false}
        activeDot={{ r: 5 }}
        isAnimationActive={false}
      />
    </LineChart>
  </ResponsiveContainer>
);
export const HorizontalBars = ({
  rows,
  y,
  x,
  label,
  unit,
  colorFor,
}: {
  rows: Row[];
  y: string;
  x: string;
  label: string;
  unit?: string;
  colorFor?: (r: Row) => string;
}) => (
  <ResponsiveContainer width="100%" height={Math.max(120, rows.length * 34 + 16)}>
    <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 48, left: 8, bottom: 0 }}>
      <XAxis type="number" hide />
      <YAxis
        type="category"
        dataKey={y}
        width={150}
        {...axis}
        axisLine={false}
        tick={{ fill: 'var(--ink)', fontSize: 13 }}
      />
      <Tooltip {...tooltip} formatter={(v) => [`${String(v)}${unit ?? ''}`, label]} />
      <Bar dataKey={x} name={label} fill="var(--chart-1)" radius={[0, 4, 4, 0]} barSize={16} isAnimationActive={false}>
        {colorFor && rows.map((r, i) => <Cell key={i} fill={colorFor(r)} />)}
        <LabelList dataKey={x} position="right" fill="var(--ink)" fontSize={12} />
      </Bar>
    </BarChart>
  </ResponsiveContainer>
);
export const StackedBars = ({
  rows,
  x,
  series,
}: {
  rows: Row[];
  x: string;
  series: { key: string; label: string; color: string }[];
}) => (
  <ResponsiveContainer width="100%" height={260}>
    <BarChart data={rows} margin={{ top: 12, right: 16, left: -12, bottom: 0 }}>
      <CartesianGrid stroke="var(--line)" vertical={false} />
      <XAxis dataKey={x} {...axis} />
      <YAxis {...axis} axisLine={false} allowDecimals={false} />
      <Tooltip {...tooltip} />
      <Legend
        iconType="square"
        iconSize={10}
        formatter={(v) => <span style={{ color: 'var(--ink)', fontSize: 13 }}>{v}</span>}
      />
      {series.map((s) => (
        <Bar
          key={s.key}
          dataKey={s.key}
          name={s.label}
          stackId="a"
          fill={s.color}
          stroke="var(--surface)"
          strokeWidth={2}
          maxBarSize={36}
          isAnimationActive={false}
        />
      ))}
    </BarChart>
  </ResponsiveContainer>
);
