import { IconExclamationTriangle } from '@central-icons-react/round-outlined-radius-3-stroke-1.5';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { Bridge, PermissionRequest } from './bridge';
import { PermissionList } from './PermissionList';

/** Shown when the bridge refuses activation for missing permissions. */
export function PermissionDialog({ bridge }: { bridge: Bridge }) {
  const { permissionRequest, dismissPermissionRequest, modeState, send } = bridge;
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Keep the last request on screen while the dialog animates closed.
  const lastReq = useRef<PermissionRequest | null>(null);
  if (permissionRequest) lastReq.current = permissionRequest;
  const req = permissionRequest ?? lastReq.current;

  const mode = req && modeState?.modes.find((m) => m.id === req.modeId);
  const regrant = req && modeState?.grants.some((g) => g.modeId === req.modeId);
  const hasShell = !!req?.missing.includes('shell');

  const approve = () => {
    if (!permissionRequest) return;
    send({ type: 'permission.grant', modeId: permissionRequest.modeId });
    send({ type: 'mode.activate', id: permissionRequest.modeId });
    dismissPermissionRequest();
  };

  return (
    <Dialog open={!!permissionRequest} onOpenChange={(o) => !o && dismissPermissionRequest()}>
      <DialogContent
        showCloseButton={false}
        // Start on 취소 so Enter never approves by accident.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
        overlayClassName="z-[60] bg-black/65"
        className="z-[60] block max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-[370px] overflow-y-auto rounded-2xl border-0 bg-sheet p-6 sm:max-w-[370px]"
      >
        {req && (
          <>
            <DialogTitle className="mb-2 text-title-md">권한 허용이 필요해요</DialogTitle>
            <DialogDescription className="mb-4 text-body-md text-sub">
              <strong className="font-medium text-foreground">{mode?.name ?? req.modeId}</strong> 모드가 맥에서 아래 동작을 하려고 합니다.
              {regrant && ' 모드 내용이 바뀌어 다시 승인이 필요합니다.'}
            </DialogDescription>
            <PermissionList permissions={req.missing} />
            {hasShell && (
              <p
                className="mt-3 flex gap-2 rounded-[10px] bg-destructive/15 px-3 py-2.5 text-body-sm text-destructive-foreground"
                role="alert"
              >
                <IconExclamationTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />이 모드는 터미널 명령을 실행합니다. 만든 사람을 신뢰할 때만
                허용하세요.
              </p>
            )}
            <div className="mt-5 flex gap-2.5">
              <Button ref={cancelRef} variant="secondary" className="h-12 flex-1 text-label-md" onClick={dismissPermissionRequest}>
                취소
              </Button>
              <Button variant={hasShell ? 'destructive' : 'default'} className="h-12 flex-1 text-label-md" onClick={approve}>
                허용하고 적용
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
