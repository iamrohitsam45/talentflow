import type { AuditLogDto } from '@talentflow/shared-types';
import { Card, Pagination, Select, Table, Td, Th } from '@talentflow/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, query } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { QueryView } from './common';

const describe = (v: unknown): string => {
  if (v === null || v === undefined) return 'none';
  if (Array.isArray(v)) return v.map(describe).join(', ');
  if (typeof v === 'object')
    return Object.entries(v)
      .map(([k, x]) => `${k}: ${describe(x)}`)
      .join('; ');
  return String(v).replace(/_/g, ' ');
};
export function AuditTable({ path, groups }: { path: string; groups: [string, string][] }) {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState('');
  const q = useQuery({
    queryKey: ['audit', path, page, action],
    queryFn: () => api.page<AuditLogDto>(`${path}${query({ page, action, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <Card>
      <div className="p-4">
        <Select
          aria-label="Event type"
          className="w-auto"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All events</option>
          {groups.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <QueryView query={q} empty={{ when: (d) => d.meta.total === 0, title: 'No events' }}>
        {(d) => (
          <>
            <Table label="Audit events">
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Who</Th>
                  <Th>Event</Th>
                  <Th>Details</Th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((e) => (
                  <tr key={e.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(e.createdAt)}</Td>
                    <Td>{e.actor}</Td>
                    <Td className="whitespace-nowrap">{e.action.replace(/[._]/g, ' ')}</Td>
                    <Td className="max-w-md text-muted">
                      {describe(e.metadata) || `${e.targetType} ${e.targetId.slice(-6)}`}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination {...d.meta} onPage={setPage} />
          </>
        )}
      </QueryView>
    </Card>
  );
}
