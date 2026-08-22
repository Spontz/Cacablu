import type { AssetClipboardCutTransfer } from './asset-clipboard';

const CHANNEL_NAME = 'cacablu-pool-cut-commit-v1';

export function publishCrossWindowCutCommit(transfer: AssetClipboardCutTransfer): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage(transfer);
  channel.close();
}

export function subscribeToCrossWindowCutCommits(
  listener: (transfer: AssetClipboardCutTransfer) => void,
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.addEventListener('message', (event: MessageEvent<unknown>) => {
    const transfer = decodeCutTransfer(event.data);
    if (transfer) listener(transfer);
  });
  return () => channel.close();
}

function decodeCutTransfer(value: unknown): AssetClipboardCutTransfer | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!isIdentity(record.sourceEditorId) || !isIdentity(record.token)) return null;
  return { sourceEditorId: record.sourceEditorId, token: record.token };
}

function isIdentity(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}
