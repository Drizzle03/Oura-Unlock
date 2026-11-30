import { PERMISSIONS, type PermissionId } from '../../shared/protocol.ts';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { RISK_LABEL, RISK_VARIANT } from './modes';
import { ListGroup } from './ui/kit';

/** Permissions with their description and risk badge; high risk gets a red label. */
export function PermissionList({ permissions, className }: { permissions: PermissionId[]; className?: string }) {
  return (
    <ListGroup as="ul" className={className}>
      {permissions.map((p) => {
        const info = PERMISSIONS[p];
        return (
          <li key={p} className="flex items-center gap-3 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <strong className={cn('text-label-md wrap-anywhere', info.risk === 'high' && 'text-destructive-foreground')}>{info.label}</strong>
              <small className="text-body-sm text-tertiary wrap-anywhere">{info.description}</small>
            </div>
            <Badge variant={RISK_VARIANT[info.risk]}>위험도 {RISK_LABEL[info.risk]}</Badge>
          </li>
        );
      })}
    </ListGroup>
  );
}
